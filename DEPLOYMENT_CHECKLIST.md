# Deployment Checklist (Render & Cloud Run)

## 1. Pre-Deployment Verification
Run locally before deploying:

```bash
npm install
npm run verify:predeploy
```

Confirm all checks report `[PASS]`:
- Node.js `>= 22.18.0` runtime (matches `.node-version`, `package.json`, and `render.yaml`)
- Dependencies and required configuration files (`render.yaml`, `firebase-applet-config.json`, `firestore.rules`)
- TypeScript type-checking (`tsc --noEmit`)
- Firestore security rules syntax (`eslint firestore.rules`)
- Vite production bundle (`dist/index.html` + hashed assets)
- Repository security test suite

Note: live Firebase, real SMS delivery, Render persistent-disk behavior, and production startup must be verified manually after deployment with your own service credentials.

## 2. Persistent PDF & Auth State Storage (Render Disk)
Render web service containers reset local files on every deploy unless a Persistent Disk is attached:
1. Attach a **Render Persistent Disk** mounted at `/var/data` (pre-configured in `render.yaml`).
2. Set `STORAGE_DIR=/var/data` in Environment Variables.
3. After deploy, verify `GET /api/health` returns `"storageMode": "custom-persistent"`, `"storageWritable": true`, and `"authStatePersisted": true`.

## 3. Required Production Environment Variables
- `NODE_ENV=production`
- `NODE_VERSION=22.18.0`
- `STORAGE_DIR=/var/data`
- `OWNER_SESSION_SECRET`: 32+ character random secret (`openssl rand -hex 32`; auto-generated when using `render.yaml`)
- `OWNER_UPLOAD_PASSWORD`: Strong password for the Owner Portal and PDF management
- `APP_URL`: Public service URL (e.g. `https://studynotes-archive.onrender.com`)

## 4. Firebase Console Post-Deploy Step
1. Open Firebase Console for project `utilitarian-method-p7jcg`.
2. Go to **Authentication -> Settings -> Authorized domains**.
3. Add your deployed Render domain (e.g. `studynotes-archive.onrender.com`) and any custom domain so Google Sign-In works in production.

## 5. Optional SMS OTP Configuration
If you want SMS OTP in addition to Google Login and Phone Number + Password:
- **Twilio**: Set valid `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, and `TWILIO_PHONE_NUMBER` (or Messaging Service SID `MG...`).
- **Fast2SMS**: Set `FAST2SMS_API_KEY`.
- If SMS credentials are unset or fail live authentication, the Phone tab automatically falls back to secure Phone Number + Password authentication without blocking users.

## 6. Instance Scaling
- Keep one Render instance while using the current disk-backed JSON stores.
- Do not enable horizontal autoscaling until student accounts, OTP challenges, rate limits, and session revocation state are moved to a shared transactional store and concurrent-write tests pass.
