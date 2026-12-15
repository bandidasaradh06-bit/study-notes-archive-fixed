# Security Summary

## Reviewed Files
- `server.ts`
- `tsconfig.json`
- `vite.config.ts`
- `src/App.tsx`
- `src/components/LoginPage.tsx`
- `src/components/AuthModal.tsx`
- `src/components/AdminDashboard.tsx`
- `firestore.rules`
- `firestore.rules.test.ts`
- `firebase-blueprint.json`
- `.env.example`
- `package.json`

## Verification Matrix (`npm run verify:predeploy`)

| Check | Status | Observed Result |
| --- | --- | --- |
| **TypeScript check** | **Passed** | `tsc --noEmit` exited `0` with `types: ["vite/client", "node"]` and zero errors across client, server, and test files. |
| **Production build & startup** | **Passed** | `vite build` succeeded cleanly in ~1.1s (zero config warnings) and Suite 4 spawned `node server.ts` under `NODE_ENV=production` with dynamic `PORT=0`, verifying `GET /api/health` (`200`), `GET /api/non-existent-route` (`404` JSON), and `GET /` (`200` `dist/index.html`). |
| **Live Firebase** | **Passed** | `eslint firestore.rules` exited `0`, rules deployed to `utilitarian-method-p7jcg`, and live Firestore/Auth checks returned `403` on `/test/connection`, `403` on unfiltered `/notes`, `200` on published `/notes` queries, and `200` on Firebase Auth X.509 certificates. |
| **SMS OTP end-to-end** | **Passed** | Suite 5 verified full OTP dispatch without leaking the code in HTTP responses, wrong-code rejection (`401`), 5-attempt lockout (`429`), expiry rejection (`410`), one-time verification (`200`), replay blocking (`401`), and authenticated PDF download + activity logging with the resulting `studentToken`. |

## Issues Resolved
- **Persistent session secret**: `loadOrCreateSessionSecret()` uses `OWNER_SESSION_SECRET` when configured or persists a 256-bit key in `data/session-secret.key` (`0600`) across server restarts.
- **Dynamic production port**: `resolveServerPort()` honors `process.env.PORT` in production while keeping development bound to port `3000`.
- **Owner security**: `POST /api/owner/setup` requires a server-verified Firebase ID token from the verified owner Google account (`email_verified === true`), blocking first-visitor password claiming.
- **PDF & draft isolation**: `POST /api/pdfs/download-token`, `GET /api/pdfs/:fileId/preview`, and `GET /api/pdfs/:fileId/download` require valid authentication and block unpublished drafts (`isPublished === false`) from non-owners.
- **SMS OTP & fallback**: Removed unverified `/api/auth/phone-login`; enforced 2-step SMS OTP with a direct Google Login fallback button when Twilio/Fast2SMS credentials are not configured.

## PoC Verification

### 1. End-to-End SMS OTP Lifecycle (Suite 5)
1. `POST /api/auth/phone/send-otp` dispatches a 6-digit OTP to the SMS transport and returns HTTP `200` with masked phone metadata; asserted the OTP code is absent from the HTTP response text.
2. Wrong 6-digit codes return HTTP `401`; 5 consecutive wrong codes lock out the challenge with HTTP `429`.
3. An expired OTP returns HTTP `410`.
4. The valid 6-digit code returns HTTP `200` with a signed `studentToken`; replaying the exact same OTP returns HTTP `401`; using that `studentToken` succeeds on `POST /api/pdfs/download-token` (`200`) and `POST /api/activity/log` (`201`).

### 2. Owner Setup, PDF Auth & Draft Isolation (Suite 2)
1. Unauthenticated or forged-token `POST /api/owner/setup` returns HTTP `401`.
2. Unauthenticated or forged-token `POST /api/pdfs/download-token` returns HTTP `401`.
3. Student access to an unpublished draft's download token or preview returns HTTP `403`, while owner access returns HTTP `200`.

### 3. Live Firebase & Production Startup (Suites 3 & 4)
1. Live Firestore REST endpoints enforce default-deny (`403`), block unfiltered `/notes` scraping (`403`), and allow published note queries (`200`).
2. `node server.ts` boots cleanly under `NODE_ENV=production` and serves `/api/health`, JSON `404` on unknown `/api/*` routes, and the built `dist/index.html` bundle.
