# Setup & Configuration

This guide covers configuring Trackist for local development, your own Supabase backend, Android builds, and CI.

> **Schema status:** A clean, schema-only database dump is committed as [`supabase/schema.sql`](supabase/schema.sql), so a fresh Supabase project can be set up from this repo without any private backups. Do **not** commit `supabase_backup.sql` — it contains live user data and credentials.

## Contents

1. [Prerequisites](#1-prerequisites)
2. [Database setup](#2-database-setup)
3. [Environment variables](#3-environment-variables)
4. [Supabase Auth](#4-supabase-auth)
5. [Edge Functions & secrets](#5-edge-functions--secrets)
6. [Cron jobs & Vault secret](#6-cron-jobs--vault-secret)
7. [Google Sign-In on Android](#7-google-sign-in-on-android)
8. [Android App Links](#8-android-app-links)
9. [CI secrets & Android builds](#9-ci-secrets--android-builds)
10. [Local development & deployment](#10-local-development--deployment)

---

## 1. Prerequisites

- Node.js 20+ and npm
- A [Supabase project](https://supabase.com/)
- A [TMDB API key](https://www.themoviedb.org/settings/api) (free; used server-side only)
- [Supabase CLI](https://supabase.com/docs/guides/cli) for deploying Edge Functions and managing secrets
- For Android builds: JDK 21, Android SDK, and optionally a Google Cloud project + Firebase project

## 2. Database setup

### What to run

In a new Supabase project's **SQL Editor**, run in order:

1. [`supabase/schema.sql`](supabase/schema.sql) — clean, schema-only dump of the current database: 17 tables, compatibility views (`watchlist`, `list_items`, `watchlist_episodes`), 23 functions, 7 triggers, 56 RLS policies, and RLS enablement. No `COPY` data, `auth.*` table definitions, or secrets.
2. [`supabase/grants.sql`](supabase/grants.sql) — restores explicit `GRANT`/`REVOKE` privileges omitted by `pg_dump --no-privileges`, restricting admin helpers and trigger functions to `service_role` and keeping the five user-facing RPCs callable by `authenticated`.
3. Extensions:

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;
```

Do **not** run [`sql.sql`](sql.sql) (a non-executable Table Editor snapshot of the old schema) or [`supabase/migrations/`](supabase/migrations/) (incremental patches already included in `schema.sql`).

Storage bucket `app-manifests` (used by the Android in-app update manifest `version.json`): create it as a **public** bucket in Storage, allow public `SELECT` on `storage.objects` for that bucket, and allow `service_role` to insert/upsert. The CI workflow uploads to `app-manifests/version.json` using a minted `service_role` JWT.

`supabase/config.toml` is gitignored because it references the production `project_id`. For local CLI work, create one with `project_id = "trackist"` and `[functions.notify-new-content] verify_jwt = false`.

[`supabase/functions/hibp-check/index.ts`](supabase/functions/hibp-check/index.ts) optionally caches lookups in `public.kv_store`. If that table is absent, the cache read/write is skipped and the HIBP lookup still works. To enable caching, create:

```sql
create table if not exists public.kv_store (
  key text primary key,
  value jsonb,
  expires_at timestamptz
);
alter table public.kv_store enable row level security;
grant select, insert, update, delete on public.kv_store to service_role;
```

### Deployment URLs

Client-side URLs are centralized in [`src/config.ts`](src/config.ts) and derived from your env vars (see [Environment variables](#3-environment-variables)), so setting `VITE_SUPABASE_URL` points the push-log and version-manifest URLs at your own project. Android App Links are the one place still tied to the original domain: update `track1st.vercel.app` in [`android/app/src/main/AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml) and the fingerprints in [`public/.well-known/assetlinks.json`](public/.well-known/assetlinks.json) for your own signing key.

## 3. Environment variables

Copy [`.env.example`](.env.example) to `.env` and fill in your values.

| Variable | Required | Purpose |
| --- | --- | --- |
| `VITE_SUPABASE_URL` | Yes | Your Supabase project URL |
| `VITE_SUPABASE_ANON_KEY` | Yes | Supabase anon / publishable key |
| `VITE_GOOGLE_WEB_CLIENT_ID` | Android Google sign-in | Google Cloud **Web application** client ID; ID token audience for Credential Manager and Supabase validation |
| `VITE_PUSH_VAPID_PUBLIC_KEY` | Web push | VAPID public key for browser push subscriptions |
| `VITE_HCAPTCHA_SITE_KEY` | hCaptcha | hCaptcha site key; hCaptcha is automatically disabled in dev, on native, and when unset |
| `VITE_HCAPTCHA_ENABLED` | No | Set `false` to force-disable hCaptcha |
| `VITE_HIBP_ENABLED` | No | Set `true` to enable breached-password checks via `hibp-check` |
| `VITE_PUBLIC_APP_URL` | No | Public origin for share links and auth redirects; defaults to `https://track1st.vercel.app` |
| `VITE_VERSION_MANIFEST_URL` | No | Android update manifest; defaults to `${VITE_SUPABASE_URL}/storage/v1/object/public/app-manifests/version.json` |
| `VITE_ANDROID_APK_URL` | No | APK download URL; defaults to `${VITE_PUBLIC_APP_URL}/track1st.apk` |

**No `VITE_TMDB_API_KEY`:** the browser does not call TMDB directly. All TMDB requests go through the `tmdb-proxy` Edge Function, which reads `TMDB_API_KEY` from server-side secrets. `VITE_TMDB_API_KEY` in a local `.env` is a leftover and is not used by the client code.

`VITE_MFA_ENABLED=true` is written by the Android CI workflow, but no client code currently reads it — MFA is always available.

## 4. Supabase Auth

In **Authentication → URL Configuration**, add these redirect URLs (adjust the domain if you deploy elsewhere):

- `https://track1st.vercel.app/login`
- `http://localhost:5173/login`
- `http://localhost:3000/login`
- `https://track1st.vercel.app/reset-password`
- `http://localhost:5173/reset-password`
- `http://localhost:3000/reset-password`
- `https://track1st.vercel.app/Settings/security`
- `http://localhost:5173/Settings/security`
- `http://localhost:3000/Settings/security`

Also add the Android custom-scheme callback (needed for web-hosted builds and builds mid-round-trip; harmless to keep):

- `com.track1st.app://auth/callback`

This must stay in sync with `nativeAuthCallbackUrl` in [`src/services/profileService.ts`](src/services/profileService.ts) and the `com.track1st.app://auth` intent filter in [`android/app/src/main/AndroidManifest.xml`](android/app/src/main/AndroidManifest.xml).

Enable the **Google** provider under **Authentication → Providers** and configure a Google OAuth client ID and secret. Users can link or unlink Google from **Settings → Security** while signed in.

## 5. Edge Functions & secrets

Deploy the functions that exist in [`supabase/functions/`](supabase/functions/):

```bash
for fn in audit-log check-new-seasons delete-account device-fingerprint \
  get-upcoming-calendar hcaptcha-verify hibp-check mfa-backup-codes \
  notify-new-content push-log revoke-session sync-movie-releases \
  sync-watch-providers tmdb-proxy; do
  supabase functions deploy "$fn" --project-ref <your-project-ref>
done
```

> `src/pages/Admin.tsx` and `src/components/layout/Navbar.tsx` call `/functions/v1/verify-admin`, but that function's source is **not in this repository**. Both callers fall back to reading `profiles.role` when the call fails, so admin checks still work without it.

### Edge Function secrets

Supabase injects `SUPABASE_URL`, `SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY` (or its equivalent on newer projects) automatically. Set the app-specific secrets:

| Secret | Required for | Notes |
| --- | --- | --- |
| `TMDB_API_KEY` | Metadata, release/provider sync, notifications | Core requirement |
| `CRON_SECRET` | Cron-triggered functions | Must match `cron_secret` in Supabase Vault (see below) |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Web push | Generate a VAPID keypair; `VAPID_SUBJECT` is a `mailto:` or `https://` contact |
| `FIREBASE_PROJECT_ID`, `FIREBASE_CLIENT_EMAIL`, `FIREBASE_PRIVATE_KEY` | Android push via FCM | Service account credentials from Firebase Cloud Messaging |
| `HCAPTCHA_SECRET_KEY` | hCaptcha verification | From hCaptcha dashboard |
| `HIBP_API_KEY` | Breached-password checks | Optional; the HIBP k-anonymity endpoint works without it |

```bash
supabase secrets set TMDB_API_KEY=<your-tmdb-api-key> --project-ref <your-project-ref>
```

[`supabase/functions/notify-new-content/config.toml`](supabase/functions/notify-new-content/config.toml) sets `verify_jwt = false` because the cron job calls it with `x-cron-secret` instead of a user JWT. Authorization is enforced inside the function (valid user JWT or matching `x-cron-secret`).

## 6. Cron jobs & Vault secret

Scheduled jobs call Edge Functions with `pg_cron` + `pg_net` and an `x-cron-secret` header that must equal `CRON_SECRET` and the `cron_secret` stored in Supabase Vault.

Set both to the same value:

```bash
supabase secrets set CRON_SECRET=<random-secret> --project-ref <your-project-ref>
```

```sql
SELECT vault.create_secret('cron_secret', '<same-random-secret>');
SELECT name FROM vault.secrets WHERE name = 'cron_secret';
```

On Windows, [`scripts/setup-cron-secret.ps1`](scripts/setup-cron-secret.ps1) and [`scripts/verify-cron-secret.ps1`](scripts/verify-cron-secret.ps1) automate checking both sides.

Schedule the jobs (replace `<your-project-ref>`):

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- 1. Notification sweep (every 15 minutes; self-throttles per user)
select cron.schedule(
  'notify-new-content-sweep',
  '*/15 * * * *',
  $job$
    select net.http_post(
      url := 'https://<your-project-ref>.supabase.co/functions/v1/notify-new-content',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'cron_secret'
          limit 1
        )
      ),
      body := '{}'::jsonb
    );
  $job$
);

-- 2. Movie release sync (every 6 hours)
select cron.schedule(
  'sync-movie-releases',
  '0 */6 * * *',
  $job$
    select net.http_post(
      url := 'https://<your-project-ref>.supabase.co/functions/v1/sync-movie-releases',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'cron_secret'
          limit 1
        )
      ),
      body := '{}'::jsonb
    );
  $job$
);

-- 3. Watch provider sync (daily at 3 AM)
select cron.schedule(
  'sync-watch-providers',
  '0 3 * * *',
  $job$
    select net.http_post(
      url := 'https://<your-project-ref>.supabase.co/functions/v1/sync-watch-providers',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-cron-secret', (
          select decrypted_secret
          from vault.decrypted_secrets
          where name = 'cron_secret'
          limit 1
        )
      ),
      body := '{}'::jsonb
    );
  $job$
);
```

If upgrading an older setup, replace the previous hourly sweep with:

```sql
select cron.unschedule('notify-new-content-hourly');
```

`check-new-seasons` is also deployed as an Edge Function and accepts `x-cron-secret`; schedule it only if you want its extra season check.

## 7. Google Sign-In on Android

Android uses **Google Credential Manager** via `@capgo/capacitor-social-login` and passes the ID token to Supabase with `signInWithIdToken`. Web keeps the normal OAuth redirect flow.

`MainActivity` implements `ModifiedMainActivityForSocialLoginPlugin` (required by the plugin when passing explicit scopes). The interface method is intentionally empty; `npx cap sync` does not overwrite `MainActivity.java`.

You need **two** OAuth clients in the same Google Cloud project:

| Client type | Where it goes |
| --- | --- |
| **Web application** | `VITE_GOOGLE_WEB_CLIENT_ID` (and the Supabase Google provider's client ID). Credential Manager uses it as the ID token audience. |
| **Android** | Google Cloud Console only — proves the APK may call Google. Never put this in `VITE_GOOGLE_WEB_CLIENT_ID`. |

The Android client must list `com.track1st.app` and the **SHA-1 of the certificate the installed APK is signed with**:

```bash
keytool -list -v -keystore android/app/upload.keystore -storetype pkcs12 \
  -alias track1st -storepass "$TRACK1ST_KEYSTORE_PASSWORD" | grep SHA1
```

Use the SHA-1 of the build you actually install (release keystore, or Play App Signing key for Play distributions). Mismatches produce `[28444] Developer console is not set up correctly`, and Google Cloud changes can take hours to propagate.

If the OAuth consent screen is in **Testing**, only accounts under **Audience → Test users** can sign in. Basic identity scopes (`openid`, `email`, `profile`) do not require sensitive-scope verification for publishing.

## 8. Android App Links

Shared `https://track1st.vercel.app/...` links open in the Android app only when Android verifies the domain against the APK signing certificate using [`public/.well-known/assetlinks.json`](public/.well-known/assetlinks.json).

Read the SHA-256 fingerprint of the release key:

```bash
keytool -list -v -keystore android/app/upload.keystore -storetype pkcs12 \
  -alias track1st -storepass "$TRACK1ST_KEYSTORE_PASSWORD" | grep SHA256
```

Add it to `sha256_cert_fingerprints` in `assetlinks.json` and redeploy. Keep old fingerprints if older installs must keep working. Replace the domain and fingerprints if you fork the project.

Verification re-runs on install/update, and on Android 15+ (API 35+) periodically in the background. Useful ADB commands:

```bash
adb shell pm get-app-links com.track1st.app
adb shell pm set-app-links --package com.track1st.app 0 all
adb shell pm verify-app-links --re-verify com.track1st.app
```

The Android CI workflow runs [`scripts/verify-assetlinks-fingerprint.cjs`](scripts/verify-assetlinks-fingerprint.cjs) and fails the build if the APK's signing fingerprint is missing from `assetlinks.json`.

## 9. CI secrets & Android builds

[`.github/workflows/android-apk.yml`](.github/workflows/android-apk.yml) builds a signed APK on every push to `main` (and via manual dispatch), publishes it to the `android-latest` GitHub Release, and uploads `version.json` to Supabase Storage for the in-app updater.

Add these under **Settings → Secrets and variables → Actions → New repository secret**:

| Secret | How to obtain it |
| --- | --- |
| `VITE_SUPABASE_URL` | Supabase → Project Settings → Data API |
| `VITE_SUPABASE_ANON_KEY` | Supabase → Project Settings → API Keys (publishable key) |
| `SUPABASE_URL` | Same URL as `VITE_SUPABASE_URL` (used by the Storage upload step) |
| `SUPABASE_JWT_SECRET` | Supabase → Project Settings → API → JWT secret; used to mint a short-lived `service_role` JWT for Storage upload |
| `VITE_HCAPTCHA_SITE_KEY` | hCaptcha dashboard |
| `VITE_PUSH_VAPID_PUBLIC_KEY` | Supabase → Project Settings → API Keys → Web Push |
| `VITE_GOOGLE_WEB_CLIENT_ID` | Google Cloud Console → Credentials → **Web application** client ID (`.apps.googleusercontent.com`) |
| `ANDROID_KEYSTORE_BASE64` | `base64 -w0 android/app/upload.keystore` |
| `ANDROID_KEYSTORE_PASSWORD` | Password protecting that keystore |
| `GOOGLE_SERVICES_JSON_B64` | `base64 -w0 android/app/google-services.json` |

Notes:

- `VITE_TMDB_API_KEY` is intentionally **not** a CI secret; the browser never calls TMDB directly.
- The workflow writes `VITE_HCAPTCHA_ENABLED=true`, `VITE_HIBP_ENABLED=true`, and `VITE_MFA_ENABLED=true` inline as feature flags and fails early with a named `::error::` if any required secret is missing.
- `android/app/upload.keystore` and `android/app/google-services.json` are gitignored. Anyone with the signing key can sign APKs accepted as updates — treat it as highly sensitive.
- `SUPABASE_JWT_SECRET` can mint `service_role` tokens. Never expose it to client code.
- The legacy `SUPABASE_SERVICE_ROLE_KEY` CI secret is no longer used.

## 10. Local development & deployment

```bash
npm install
cp .env.example .env    # fill in your Supabase URL and anon key
npm run dev             # http://localhost:5173
npm run lint
npm run build           # type-check + production build into dist/
npm run preview
```

For deployment:

- **Web (Vercel):** [`vercel.json`](vercel.json) provides SPA rewrites, a rewrite for `/track1st.apk`, and security headers (CSP, `X-Frame-Options`, etc.). Set the client-side `VITE_*` variables in the Vercel project settings. Update the CSP, the `/track1st.apk` rewrite target, and the Android App Link domain/fingerprints if you deploy to your own domain/project.
- **Android:** `npm run build && npx cap sync android`, then build in Android Studio or `cd android && ./gradlew assembleRelease`. Debug builds can use a local keystore; release builds need the CI/production signing setup above.
