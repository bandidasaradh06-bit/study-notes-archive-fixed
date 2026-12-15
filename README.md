# StudyNotes — Student Notes & Exam Archive

Full-stack academic notes, exam papers, and syllabus archive built with React, Vite, Express (`server.ts`), and Firebase Firestore/Authentication.

## Requirements
- **Node.js `>= 22.18.0`** (matches `.node-version`, `render.yaml`, and the compiled `node dist/server.mjs` production startup)

## Local Development

```bash
npm install
npm run dev
```

## Pre-Deployment Verification

Run the full pre-deployment script before pushing or deploying:

```bash
npm run verify:predeploy
```

This verifies Node.js version, dependencies, deployment config (`render.yaml`, Firebase config), TypeScript (`tsc --noEmit`), Firestore security rules linting, Vite production bundle (`dist/`), and the repository security test suite. Live Firebase connectivity, real SMS delivery, Render persistent-disk behavior, and production startup must also be verified in the deployed environment using your own credentials.

## Production Startup

```bash
npm run build
NODE_ENV=production npm start
```

## Deploying to Render

### Option A: Blueprint Deploy (`render.yaml`) — Recommended
1. Push this repository to GitHub/GitLab.
2. In the Render Dashboard, choose **New + -> Blueprint** and select your repository.
3. Render automatically reads `render.yaml`, which configures:
   - **Node.js `22.18.0`** (`NODE_VERSION`)
   - **Build Command**: `npm install && npm run build`
   - **Start Command**: `npm start` (runs the compiled Express bundle at `dist/server.mjs`)
   - **Health Check Path**: `/api/health`
   - **Persistent Disk**: 5 GB mounted at `/var/data` with `STORAGE_DIR=/var/data` (keeps uploaded PDFs, catalog metadata, student accounts, and persisted OTP/rate-limit/session-revocation state intact across restarts and redeploys)
   - **Auto-generated `OWNER_SESSION_SECRET`**
4. Fill in the remaining prompted environment variables:
   - `OWNER_UPLOAD_PASSWORD`: Strong password for the Owner Portal.
   - `APP_URL`: Your Render URL (e.g. `https://studynotes-archive.onrender.com`).
   - *(Optional)* `TWILIO_ACCOUNT_SID`, `TWILIO_AUTH_TOKEN`, `TWILIO_PHONE_NUMBER` or `FAST2SMS_API_KEY` for SMS OTP.
5. **Authorize your Render domain in Firebase**:
   - Open Firebase Console -> **Authentication -> Settings -> Authorized domains**.
   - Add your Render domain (e.g. `studynotes-archive.onrender.com`) and any custom domain so Google Sign-In popups succeed.

### Option B: Manual Render Web Service
- **Runtime**: Node (`NODE_VERSION=22.18.0`)
- **Build Command**: `npm install && npm run build`
- **Start Command**: `npm start` (runs the compiled Express bundle at `dist/server.mjs`)
- **Health Check Path**: `/api/health`
- **Persistent Disk** *(Starter plan or above)*: Mount path `/var/data` and set `STORAGE_DIR=/var/data`
- **Required Environment Variables**: `NODE_ENV=production`, `STORAGE_DIR=/var/data`, `OWNER_SESSION_SECRET` (32+ random hex chars), `OWNER_UPLOAD_PASSWORD`, `APP_URL`

## Environment Variables (`.env.example`)
- `PORT`: Production HTTP port (injected automatically by Render / Cloud Run; development defaults to `3000`).
- `STORAGE_DIR`: Persistent disk root (e.g. `/var/data`). Uploaded PDFs are written to `<STORAGE_DIR>/uploads/pdfs` and JSON metadata to `<STORAGE_DIR>/data`.
- `OWNER_SESSION_SECRET`: 32+ character HMAC signing secret for sessions and 15-minute PDF download tokens.
- `OWNER_UPLOAD_PASSWORD`: Owner password for PDF uploads and catalog management.
- `APP_URL` / `ALLOWED_ORIGINS`: Trusted origin(s) for browser mutation checks.
- `TWILIO_*` / `FAST2SMS_API_KEY`: Optional SMS OTP credentials (if omitted or unauthenticated, the Phone tab automatically provides salted scrypt Phone Number + Password authentication alongside Google Login).


## External Production Checks (must be performed with your accounts)

The local verification script cannot authenticate to your Firebase project, send real SMS messages, or validate your Render account and persistent disk. Before announcing the site as production-ready, verify Google sign-in with an authorized Firebase domain, test OTP delivery with configured provider credentials, upload and retrieve a PDF after a redeploy, and confirm `/api/health` reports persistent storage as writable.


## Scaling note
The current JSON-backed student/account/catalog and rate-limit stores are persisted on the attached disk and are suitable for a single Render instance. Keep the service at one instance. Before enabling multiple instances or horizontal autoscaling, migrate shared account, OTP, and rate-limit state to a shared database/cache (for example Firestore or Redis) and test concurrent writes.
