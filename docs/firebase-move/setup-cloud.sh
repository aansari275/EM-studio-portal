#!/usr/bin/env bash
# One-time Google Cloud setup for moving EM Studio and easternmills.com from Netlify to Firebase
# (project easternmillscom). Run it once in Google Cloud Shell (shell.cloud.google.com), signed in as the
# project owner. It only adds things; it deletes nothing, changes no DNS and leaves the ERP untouched.
#
# It asks for each secret value. Copy each one from Netlify: Project > Site configuration > Environment
# variables (em-studio-portal for the first two, eastern-mills-website for the rest). Nothing is echoed.
set -euo pipefail

PROJECT=easternmillscom
PROJECT_NUMBER=249673281284
REGION=us-central1
SITE=easternmills-studio
POOL=github
PROVIDER=em-websites
DEPLOY_SA=em-studio-deploy@${PROJECT}.iam.gserviceaccount.com
FN_SA=em-studio-fn@${PROJECT}.iam.gserviceaccount.com
WEB_SA=firebase-app-hosting-compute@${PROJECT}.iam.gserviceaccount.com
BUCKET=easternmillscom.firebasestorage.app

gcloud config set project "$PROJECT" >/dev/null
say() { printf '\n== %s\n' "$*"; }
TOKEN() { gcloud auth print-access-token; }

say "Turning on the services Firebase needs"
gcloud services enable firebasehosting.googleapis.com cloudfunctions.googleapis.com run.googleapis.com \
  cloudbuild.googleapis.com artifactregistry.googleapis.com cloudscheduler.googleapis.com \
  secretmanager.googleapis.com iamcredentials.googleapis.com sts.googleapis.com eventarc.googleapis.com \
  pubsub.googleapis.com firebaseapphosting.googleapis.com developerconnect.googleapis.com \
  identitytoolkit.googleapis.com

say "Hosting site ${SITE} for EM Studio"
curl -s -X POST -H "Authorization: Bearer $(TOKEN)" -H "Content-Type: application/json" \
  "https://firebasehosting.googleapis.com/v1beta1/projects/${PROJECT}/sites?siteId=${SITE}" -d '{}' \
  | grep -E '"name"|"defaultUrl"|"message"' || true

say "Service accounts"
gcloud iam service-accounts describe "$DEPLOY_SA" >/dev/null 2>&1 || \
  gcloud iam service-accounts create em-studio-deploy --display-name="EM Studio deploy (GitHub Actions)"
gcloud iam service-accounts describe "$FN_SA" >/dev/null 2>&1 || \
  gcloud iam service-accounts create em-studio-fn --display-name="EM Studio functions (runtime)"

say "Roles for the deploy account (deploy only, no data access)"
for ROLE in roles/firebasehosting.admin roles/cloudfunctions.admin roles/run.admin roles/cloudscheduler.admin \
            roles/secretmanager.viewer roles/firebase.viewer roles/serviceusage.serviceUsageConsumer; do
  gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:${DEPLOY_SA}" --role="$ROLE" \
    --condition=None --quiet >/dev/null
done
gcloud iam service-accounts add-iam-policy-binding "$FN_SA" --member="serviceAccount:${DEPLOY_SA}" \
  --role=roles/iam.serviceAccountUser --quiet >/dev/null

say "Keyless GitHub sign-in (main branch of the two repos only)"
gcloud iam workload-identity-pools describe "$POOL" --location=global >/dev/null 2>&1 || \
  gcloud iam workload-identity-pools create "$POOL" --location=global --display-name="GitHub"
gcloud iam workload-identity-pools providers describe "$PROVIDER" --location=global --workload-identity-pool="$POOL" >/dev/null 2>&1 || \
  gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" --location=global --workload-identity-pool="$POOL" \
    --display-name="EM websites" --issuer-uri="https://token.actions.githubusercontent.com" \
    --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
    --attribute-condition="assertion.repository in ['aansari275/em-studio-portal'] && assertion.ref == 'refs/heads/main'"
gcloud iam service-accounts add-iam-policy-binding "$DEPLOY_SA" --role=roles/iam.workloadIdentityUser --quiet \
  --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/attribute.repository/aansari275/em-studio-portal" >/dev/null

put_secret() { # name, prompt, account allowed to read it
  local name="$1" prompt="$2" reader="$3" val=""
  while [ -z "$val" ]; do read -rsp "$prompt: " val; echo; done
  gcloud secrets describe "$name" >/dev/null 2>&1 || gcloud secrets create "$name" --replication-policy=automatic >/dev/null
  printf '%s' "$val" | gcloud secrets versions add "$name" --data-file=- >/dev/null
  gcloud secrets add-iam-policy-binding "$name" --member="serviceAccount:${reader}" \
    --role=roles/secretmanager.secretAccessor --quiet >/dev/null
  echo "   saved $name"
}

say "EM Studio secrets (Netlify project em-studio-portal)"
put_secret STUDIO_GEMINI_API_KEY "GEMINI_API_KEY" "$FN_SA"
put_secret STUDIO_MCP_TOKEN "MCP_TOKEN" "$FN_SA"

say "Sign-in domains for staff on EM Studio"
CFG=$(curl -s -H "Authorization: Bearer $(TOKEN)" -H "x-goog-user-project: ${PROJECT}" \
  "https://identitytoolkit.googleapis.com/admin/v2/projects/${PROJECT}/config")
DOMAINS=$(printf '%s' "$CFG" | python3 -c '
import json,sys
d=json.load(sys.stdin).get("authorizedDomains",[])
for x in ["easternmills-studio.web.app","easternmills-studio.firebaseapp.com","studio.easternmills.com"]:
    if x not in d: d.append(x)
print(json.dumps({"authorizedDomains":d}))')
curl -s -X PATCH -H "Authorization: Bearer $(TOKEN)" -H "x-goog-user-project: ${PROJECT}" -H "Content-Type: application/json" \
  "https://identitytoolkit.googleapis.com/admin/v2/projects/${PROJECT}/config?updateMask=authorizedDomains" -d "$DOMAINS" \
  | grep -o '"authorizedDomains"' >/dev/null && echo "   added"

say "Website: the App Hosting server account and its data access"
if ! gcloud iam service-accounts describe "$WEB_SA" >/dev/null 2>&1; then
  echo "   Create the App Hosting backend first (Firebase console > App Hosting), then run this script again."
  exit 1
fi
gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:${WEB_SA}" --role=roles/datastore.user \
  --condition=None --quiet >/dev/null
gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" --member="serviceAccount:${WEB_SA}" \
  --role=roles/storage.objectAdmin --quiet >/dev/null

say "Website secrets (Netlify project eastern-mills-website). Type none if a name is not there."
for NAME in GMAIL_USER GMAIL_APP_PASSWORD RESEND_API_KEY GEMINI_API_KEY ADMIN_PASSWORD AUTH_SECRET_KEY \
            PRODUCTS_PASSWORD STUDIO_PASSWORD ANALYTICS_REPORT_API_KEY LEADS_INTAKE_URL LEADS_INTAKE_KEY; do
  put_secret "WEB_${NAME}" "$NAME" "$WEB_SA"
done

say "Weekly and monthly analytics emails (were Netlify timers)"
KEY=$(gcloud secrets versions access latest --secret=WEB_ANALYTICS_REPORT_API_KEY)
for J in weekly monthly; do
  SCHED='0 9 * * 1'; [ "$J" = monthly ] && SCHED='0 9 1 * *'
  gcloud scheduler jobs describe "web-${J}-analytics-email" --location="$REGION" >/dev/null 2>&1 && continue
  gcloud scheduler jobs create http "web-${J}-analytics-email" --location="$REGION" --schedule="$SCHED" --time-zone=UTC \
    --uri="https://easternmills.com/api/admin/analytics-report" --http-method=POST \
    --headers="Content-Type=application/json,Authorization=Bearer ${KEY}" \
    --message-body="{\"type\":\"${J}\",\"email\":\"abdulansari@easternmills.com\"}" >/dev/null
  echo "   ${J} job made"
done
unset KEY

say "Done. Tell Claude the setup finished; it will start both deploys from GitHub."
