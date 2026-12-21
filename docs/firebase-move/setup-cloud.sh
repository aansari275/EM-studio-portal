#!/usr/bin/env bash
# One command to move EM Studio and easternmills.com from Netlify to Firebase (project easternmillscom).
# Run it once in Google Cloud Shell (shell.cloud.google.com), signed in as the project owner.
#
# What it asks of you, in order:
#   1. Netlify: open the link it prints and press Authorize. It then reads the two sites' environment
#      variables straight from Netlify and saves them in Google Secret Manager. No value is ever printed.
#   2. Firebase: open the link it prints, sign in with Google, paste back the code (only if Firebase is not
#      signed in yet in this Cloud Shell).
#   3. The website backend (only if it does not exist yet): Firebase asks a few questions. Answers are printed
#      just before. It also shows a GitHub link to approve once.
# It only adds things: it deletes nothing, changes no DNS and leaves the ERP alone. It signs out of Netlify at the end.
set -euo pipefail

PROJECT=easternmillscom
PROJECT_NUMBER=249673281284
REGION=us-central1
SITE=easternmills-studio
BACKEND=easternmills-website
POOL=github
PROVIDER=em-websites
DEPLOY_SA=em-studio-deploy@${PROJECT}.iam.gserviceaccount.com
FN_SA=em-studio-fn@${PROJECT}.iam.gserviceaccount.com
WEB_SA=firebase-app-hosting-compute@${PROJECT}.iam.gserviceaccount.com
BUCKET=easternmillscom.firebasestorage.app
NETLIFY_ACCOUNT=68988b7e45b79df852c8628d
NETLIFY_STUDIO_SITE=fec3a32b-60bc-4ad6-acab-2e915f5dafb3
NETLIFY_WEB_SITE=99a0cf0e-3a2d-4349-9baa-ca96fa4d384d
NETLIFY="npx --yes netlify-cli@17"
FIREBASE="npx --yes firebase-tools@14"

gcloud config set project "$PROJECT" >/dev/null 2>&1
say() { printf '\n== %s\n' "$*"; }
TOKEN() { gcloud auth print-access-token; }
WORK=$(mktemp -d); chmod 700 "$WORK"; trap 'rm -rf "$WORK"' EXIT

say "1/8 Turning on the Google services Firebase needs"
gcloud services enable firebasehosting.googleapis.com cloudfunctions.googleapis.com run.googleapis.com \
  cloudbuild.googleapis.com artifactregistry.googleapis.com cloudscheduler.googleapis.com \
  secretmanager.googleapis.com iamcredentials.googleapis.com sts.googleapis.com eventarc.googleapis.com \
  pubsub.googleapis.com firebaseapphosting.googleapis.com developerconnect.googleapis.com \
  identitytoolkit.googleapis.com

say "2/8 Netlify sign-in: open the link below and press Authorize"
$NETLIFY login
$NETLIFY api getEnvVars --data "{\"account_id\":\"${NETLIFY_ACCOUNT}\",\"site_id\":\"${NETLIFY_STUDIO_SITE}\"}" > "$WORK/studio.json"
$NETLIFY api getEnvVars --data "{\"account_id\":\"${NETLIFY_ACCOUNT}\",\"site_id\":\"${NETLIFY_WEB_SITE}\"}" > "$WORK/web.json"
$NETLIFY logout >/dev/null 2>&1 || true
echo "   read both sites' settings, signed out of Netlify"

# Prints one variable's production value (else its all-contexts value) to stdout, for a pipe only. Exit 3 if absent.
netlify_value() {
  python3 - "$1" "$2" <<'PY'
import json, sys
path, key = sys.argv[1], sys.argv[2]
raw = open(path).read()
data = json.loads(raw[raw.index('['):]) if '[' in raw else []
for v in data:
    if v.get('key') == key:
        vals = {x.get('context'): x.get('value') for x in v.get('values', [])}
        val = vals.get('production') or vals.get('all') or next((x for x in vals.values() if x), '')
        if val:
            sys.stdout.write(val); sys.exit(0)
sys.exit(3)
PY
}

MISSING=()
save_secret() { # secret name, netlify file, netlify key, account allowed to read it
  local name="$1" file="$2" key="$3" reader="$4"
  gcloud secrets describe "$name" >/dev/null 2>&1 || gcloud secrets create "$name" --replication-policy=automatic >/dev/null
  if netlify_value "$file" "$key" >/dev/null 2>&1; then
    netlify_value "$file" "$key" | gcloud secrets versions add "$name" --data-file=- >/dev/null
    echo "   saved $name"
  else
    printf 'none' | gcloud secrets versions add "$name" --data-file=- >/dev/null
    MISSING+=("$key"); echo "   $key is not set on Netlify, saved as none"
  fi
  gcloud secrets add-iam-policy-binding "$name" --member="serviceAccount:${reader}" \
    --role=roles/secretmanager.secretAccessor --quiet >/dev/null
}

say "3/8 EM Studio: Hosting site, service accounts and keyless GitHub sign-in"
curl -s -X POST -H "Authorization: Bearer $(TOKEN)" -H "Content-Type: application/json" \
  "https://firebasehosting.googleapis.com/v1beta1/projects/${PROJECT}/sites?siteId=${SITE}" -d '{}' \
  | grep -E '"defaultUrl"|"message"' || true
gcloud iam service-accounts describe "$DEPLOY_SA" >/dev/null 2>&1 || \
  gcloud iam service-accounts create em-studio-deploy --display-name="EM Studio deploy (GitHub Actions)"
gcloud iam service-accounts describe "$FN_SA" >/dev/null 2>&1 || \
  gcloud iam service-accounts create em-studio-fn --display-name="EM Studio functions (runtime)"
for ROLE in roles/firebasehosting.admin roles/cloudfunctions.admin roles/run.admin roles/cloudscheduler.admin \
            roles/secretmanager.viewer roles/firebase.viewer roles/serviceusage.serviceUsageConsumer; do
  gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:${DEPLOY_SA}" --role="$ROLE" \
    --condition=None --quiet >/dev/null
done
gcloud iam service-accounts add-iam-policy-binding "$FN_SA" --member="serviceAccount:${DEPLOY_SA}" \
  --role=roles/iam.serviceAccountUser --quiet >/dev/null
gcloud iam workload-identity-pools describe "$POOL" --location=global >/dev/null 2>&1 || \
  gcloud iam workload-identity-pools create "$POOL" --location=global --display-name="GitHub"
gcloud iam workload-identity-pools providers describe "$PROVIDER" --location=global --workload-identity-pool="$POOL" >/dev/null 2>&1 || \
  gcloud iam workload-identity-pools providers create-oidc "$PROVIDER" --location=global --workload-identity-pool="$POOL" \
    --display-name="EM websites" --issuer-uri="https://token.actions.githubusercontent.com" \
    --attribute-mapping="google.subject=assertion.sub,attribute.repository=assertion.repository,attribute.ref=assertion.ref" \
    --attribute-condition="assertion.repository in ['aansari275/EM-studio-portal'] && assertion.ref == 'refs/heads/main'"
gcloud iam service-accounts add-iam-policy-binding "$DEPLOY_SA" --role=roles/iam.workloadIdentityUser --quiet \
  --member="principalSet://iam.googleapis.com/projects/${PROJECT_NUMBER}/locations/global/workloadIdentityPools/${POOL}/attribute.repository/aansari275/EM-studio-portal" >/dev/null

say "4/8 EM Studio secrets, from Netlify"
save_secret STUDIO_GEMINI_API_KEY "$WORK/studio.json" GEMINI_API_KEY "$FN_SA"
save_secret STUDIO_MCP_TOKEN "$WORK/studio.json" MCP_TOKEN "$FN_SA"

say "5/8 Staff sign-in domains for EM Studio"
DOMAINS=$(curl -s -H "Authorization: Bearer $(TOKEN)" -H "x-goog-user-project: ${PROJECT}" \
  "https://identitytoolkit.googleapis.com/admin/v2/projects/${PROJECT}/config" | python3 -c '
import json,sys
d=json.load(sys.stdin).get("authorizedDomains",[])
for x in ["easternmills-studio.web.app","easternmills-studio.firebaseapp.com","studio.easternmills.com"]:
    if x not in d: d.append(x)
print(json.dumps({"authorizedDomains":d}))')
curl -s -X PATCH -H "Authorization: Bearer $(TOKEN)" -H "x-goog-user-project: ${PROJECT}" -H "Content-Type: application/json" \
  "https://identitytoolkit.googleapis.com/admin/v2/projects/${PROJECT}/config?updateMask=authorizedDomains" -d "$DOMAINS" \
  | grep -q '"authorizedDomains"' && echo "   added"

say "6/8 Website backend on App Hosting"
if ! $FIREBASE projects:list >/dev/null 2>&1; then
  echo "   Firebase sign-in: open the link, sign in with Google, paste the code back here."
  $FIREBASE login --no-localhost
fi
if $FIREBASE apphosting:backends:get "$BACKEND" --project "$PROJECT" >/dev/null 2>&1; then
  echo "   backend $BACKEND already exists"
else
  cat <<'ANSWERS'
   Firebase will now ask some questions. Give these answers:
     region: us-central1
     GitHub: approve the link it shows, then pick repository aansari275/Easternmills-website
     root directory: /        live branch: move-to-firebase        automatic rollouts: yes
     backend name: easternmills-website        web app: create a new one (or skip)
     roll out now: no (the secrets come next; Claude starts the first build after this)
ANSWERS
  $FIREBASE apphosting:backends:create --project "$PROJECT"
fi

say "7/8 Website data access and secrets, from Netlify"
gcloud projects add-iam-policy-binding "$PROJECT" --member="serviceAccount:${WEB_SA}" --role=roles/datastore.user \
  --condition=None --quiet >/dev/null
gcloud storage buckets add-iam-policy-binding "gs://${BUCKET}" --member="serviceAccount:${WEB_SA}" \
  --role=roles/storage.objectAdmin --quiet >/dev/null
for NAME in GMAIL_USER GMAIL_APP_PASSWORD RESEND_API_KEY GEMINI_API_KEY ADMIN_PASSWORD AUTH_SECRET_KEY \
            PRODUCTS_PASSWORD STUDIO_PASSWORD ANALYTICS_REPORT_API_KEY LEADS_INTAKE_URL LEADS_INTAKE_KEY; do
  save_secret "WEB_${NAME}" "$WORK/web.json" "$NAME" "$WEB_SA"
done

say "8/8 Weekly and monthly analytics emails (were Netlify timers)"
for J in weekly monthly; do
  SCHED='0 9 * * 1'; [ "$J" = monthly ] && SCHED='0 9 1 * *'
  if gcloud scheduler jobs describe "web-${J}-analytics-email" --location="$REGION" >/dev/null 2>&1; then continue; fi
  gcloud scheduler jobs create http "web-${J}-analytics-email" --location="$REGION" --schedule="$SCHED" --time-zone=UTC \
    --uri="https://easternmills.com/api/admin/analytics-report" --http-method=POST \
    --headers="Content-Type=application/json,Authorization=Bearer $(gcloud secrets versions access latest --secret=WEB_ANALYTICS_REPORT_API_KEY)" \
    --message-body="{\"type\":\"${J}\",\"email\":\"abdulansari@easternmills.com\"}" >/dev/null
  echo "   ${J} job made"
done

say "Done."
[ ${#MISSING[@]} -gt 0 ] && echo "Not set on Netlify (saved as none): ${MISSING[*]}"
echo "Tell Claude the setup finished; it starts both deploys from GitHub."
