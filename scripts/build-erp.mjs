// The studio as a part of the ERP: node scripts/build-erp.mjs <folder>. The ERP's own web deploy runs this (empl-erp, .github/workflows/deploy-web.yml)
// and puts the folder at erp.easternmills.com/studio. Needs VITE_SUPABASE_PUBLISHABLE_KEY, the ERP's browser key.
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
const out = resolve(process.argv[2] || 'dist-erp');
if (!/^sb_publishable_/.test(process.env.VITE_SUPABASE_PUBLISHABLE_KEY || '')) { console.error('VITE_SUPABASE_PUBLISHABLE_KEY (sb_publishable_...) is missing'); process.exit(1); }
const env = {
  ...process.env, VITE_IN_ERP: '1', STUDIO_BASE: '/studio/',
  // the public web config of project easternmillscom, the same as in deploy-firebase.yml (it ships in every page anyway)
  VITE_FIREBASE_API_KEY: 'AIzaSyBSnzCBh-nhQs2nNuPpV_xpRp29FyUyHuc', VITE_FIREBASE_MESSAGING_SENDER_ID: '249673281284', VITE_FIREBASE_APP_ID: '1:249673281284:web:2ca71b5a1d41936d0d2a51',
};
for (const a of [['tsc', '-b'], ['vite', 'build', '--outDir', out, '--emptyOutDir']]) { const r = spawnSync('npx', a, { env, stdio: 'inherit' }); if (r.status) process.exit(r.status); }
