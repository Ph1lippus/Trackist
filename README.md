# Trackist

Trackist is a modern watchlist app for tracking movies and TV shows in one place. It is built with React, TypeScript, and Supabase, with a focus on fast everyday tracking, privacy-conscious account controls, and a polished desktop/mobile experience.

**This product uses the TMDB API but is not endorsed or certified by TMDB.**

## Features

- **Authentication & account security** — Email/password sign-up and login, Google sign-in, password recovery, manual Google account linking/unlinking, optional TOTP two-factor authentication, session management, and account deletion flows.
- **Discover movies & TV shows** — Search TMDB-powered titles and browse cast/crew details.
- **Personal watchlists** — Track titles as planning, watching, completed, or caught up. Watchlists can be private or shared publicly.
- **Episode tracking for TV** — Mark individual episodes as watched/unwatched and track season/show progress.
- **Rewatch tracking** — Log rewatches without losing your original progress:
  - **Movies:** log a movie rewatch from the movie detail page.
  - **TV episodes:** log an individual episode replay from the episode list.
  - **Finished TV shows:** use **Rewatch All Episodes** on a completed/caught-up TV show to record a full-show rewatch and log every previously watched episode in one action.
  - Rewatch counts are shown in the UI, and individual rewatch entries can be removed from **Statistics** if you logged one by mistake.
- **Statistics** — View watch history insights including totals, runtime, status breakdowns, completion rates, and rewatch activity (movie rewatches, episode replays, completed TV rewatches, rewatched titles, and recent rewatch history).
- **Lists & profiles** — Create custom lists, follow users/lists, and view profile/watch activity.
- **Notifications** — Web and native push notifications for new episodes, new seasons, and movie releases (theatrical/digital), with configurable preferences.
- **Progressive episode discovery** — Detects newly available episodes and helps surface shows you should continue watching.
- **Responsive web + native app** — Responsive web UI plus Capacitor-based Android/iOS app support.
- **Addon integration** — Open episodes in Stremio or other supported media-player deep links.

## Screenshots

![Trackist preview](https://track1st.vercel.app/og-image.png)

## Tech Stack

| Layer | Technology |
| --- | --- |
| **Frontend** | React 19, TypeScript, Vite, React Router 7, Zustand |
| **UI** | Bootstrap 5, Font Awesome, Lucide React, custom CSS |
| **Backend & Database** | Supabase (PostgreSQL, Auth, Realtime, Edge Functions, Vault, pg_cron) |
| **Data APIs** | [TMDB](https://www.themoviedb.org/documentation/api) for movie/TV metadata |
| **Performance** | React Virtuoso for large lists, client-side caching with a 6-hour TTL |
| **Deployment** | Vercel (Speed Insights & Analytics) |
| **Native** | Capacitor (Android/iOS) |

## Getting Started

### Prerequisites

- Node.js 20+
- npm
- A [TMDB API key](https://www.themoviedb.org/settings/api) (free)
- A [Supabase project](https://supabase.com/)
- [Supabase CLI](https://supabase.com/docs/guides/cli) (`npm install -g supabase`)

### Environment Variables

Create a `.env` file in the project root:

```env
VITE_SUPABASE_URL=your_supabase_url
VITE_SUPABASE_ANON_KEY=your_supabase_anon_key
VITE_TMDB_API_KEY=your_tmdb_api_key
```

> `VITE_TMDB_API_KEY` is used for local/dev configuration where applicable. In production, TMDB requests are proxied through the `tmdb-proxy` Supabase Edge Function, which reads `TMDB_API_KEY` from server-side secrets.

### Database Setup

1. Create a new Supabase project.
2. Open the Supabase dashboard → **SQL Editor**.
3. Run the base schema from [`sql.sql`](sql.sql).
4. Run migration SQLs from [`supabase/migrations/`](supabase/migrations/) as needed for your project state. If you are setting up an existing environment incrementally, make sure the rewatch migrations are applied:

```sql
-- Rewatch history/events
-- supabase/migrations/20261221123000_rewatch_events.sql
-- supabase/migrations/20261221225752_rewatch_events_controls.sql
-- supabase/migrations/20261221230222_require_episode_before_tv_rewatch.sql
-- supabase/migrations/20261222181100_bulk_tv_rewatch_episodes.sql
```

Other important migrations in this repo include notification, push, throttle, profile, media-normalization, and notification-fix updates. Use the full `supabase/migrations/` directory as the source of truth for incremental schema changes.

5. Enable required extensions in the Supabase SQL Editor:

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;
```

### Supabase Auth Configuration

In **Authentication → URL Configuration**, add these redirect URLs:

- `https://track1st.vercel.app/login`
- `http://localhost:5173/login`
- `http://localhost:3000/login`
- `https://track1st.vercel.app/reset-password`
- `http://localhost:5173/reset-password`
- `http://localhost:3000/reset-password`
- `https://track1st.vercel.app/Settings/security`
- `http://localhost:5173/Settings/security`
- `http://localhost:3000/Settings/security`

Also add the Android app callback (needed by web-hosted builds and mid-round-trip updates; harmless to keep):

- `com.track1st.app://auth/callback`

This must stay in sync with `nativeAuthCallbackUrl` in `src/services/profileService.ts` and the `com.track1st.app://auth` intent filter in `android/app/src/main/AndroidManifest.xml`.

Enable the **Google** provider in **Authentication → Providers** and configure its Google OAuth client ID and secret. Users can link or unlink Google manually from **Settings → Security** while signed in.

### Google Sign-In on Android

Android does not use a browser round-trip. `@capgo/capacitor-social-login` uses **Google Credential Manager** (the native account picker) and passes the resulting ID token to Supabase via `signInWithIdToken`. The web build keeps the normal OAuth redirect flow.

`MainActivity` must implement `ModifiedMainActivityForSocialLoginPlugin`. The plugin rejects calls that pass explicit `scopes` unless the activity implements this marker interface. The interface method has an empty body by design; `npx cap sync` does not overwrite `MainActivity.java`.

This requires **two** OAuth clients in the **same** Google Cloud project:

| Client type | Where it goes |
| --- | --- |
| **Web application** | `VITE_GOOGLE_WEB_CLIENT_ID`. Credential Manager uses this as the ID token audience, and Supabase validates against it. |
| **Android** | Google Cloud Console only — proves the APK may call Google. Never passed to `VITE_GOOGLE_WEB_CLIENT_ID`. |

The Android client must list `com.track1st.app` and the **SHA-1 of the certificate the installed APK is signed with**:

```bash
keytool -list -v -keystore android/app/upload.keystore -storetype pkcs12 \
  -alias track1st -storepass "$TRACK1ST_KEYSTORE_PASSWORD" | grep SHA1
```

Use the SHA-1 of the build you actually install (release keystore, or Play App Signing key if distributed through Play). Google rejects mismatches with `[28444] Developer console is not set up correctly`. Console changes can take a few hours to propagate.

If the OAuth consent screen is in **Testing**, only accounts listed under **Audience → Test users** can sign in. Publish the app for public use. This app only requests basic identity scopes (`openid`, `email`, `profile`), so publishing does not require sensitive-scope verification.

### Android App Links (Shared Links Opening the App)

Shared `https://track1st.vercel.app/...` links open inside the Android app only when Android verifies the domain against the app signing certificate using `public/.well-known/assetlinks.json`.

Read the SHA-256 fingerprint of the release signing key:

```bash
keytool -list -v -keystore android/app/upload.keystore -storetype pkcs12 \
  -alias track1st -storepass "$TRACK1ST_KEYSTORE_PASSWORD" | grep SHA256
```

Add the fingerprint to `sha256_cert_fingerprints` in `public/.well-known/assetlinks.json` and redeploy. Keep previous fingerprints if you need older installs to keep working.

Verification timing:

- Installing/updating the app re-runs verification.
- Android 15+ (API 35+) can re-verify periodically in the background.
- Android 14 and lower generally re-verify on install/update.

Useful ADB checks:

```bash
# Per-domain verification state
adb shell pm get-app-links com.track1st.app

# Reset and force re-verification
adb shell pm set-app-links --package com.track1st.app 0 all
adb shell pm verify-app-links --re-verify com.track1st.app
```

The Android workflow enforces this check: `scripts/verify-assetlinks-fingerprint.cjs` fails the build if the APK signing fingerprint is missing from `assetlinks.json`.

### Edge Functions Setup

Deploy edge functions from `supabase/functions/`:

```bash
supabase functions deploy tmdb-proxy --project-ref <your-project-ref>
supabase functions deploy notify-new-content --project-ref <your-project-ref>
supabase functions deploy check-new-seasons --project-ref <your-project-ref>
supabase functions deploy sync-movie-releases --project-ref <your-project-ref>
supabase functions deploy sync-watch-providers --project-ref <your-project-ref>
supabase functions deploy get-upcoming-calendar --project-ref <your-project-ref>
supabase functions deploy audit-log --project-ref <your-project-ref>
supabase functions deploy device-fingerprint --project-ref <your-project-ref>
supabase functions deploy hcaptcha-verify --project-ref <your-project-ref>
supabase functions deploy hibp-check --project-ref <your-project-ref>
supabase functions deploy mfa-backup-codes --project-ref <your-project-ref>
supabase functions deploy push-log --project-ref <your-project-ref>
supabase functions deploy revoke-session --project-ref <your-project-ref>
supabase functions deploy delete-account --project-ref <your-project-ref>
supabase functions deploy verify-admin --project-ref <your-project-ref>
```

Set required edge function secrets:

```bash
supabase secrets set TMDB_API_KEY=<your-tmdb-api-key> --project-ref <your-project-ref>
```

If you want push notifications, also set:

```bash
supabase secrets set VAPID_PUBLIC_KEY=<your-vapid-public-key> --project-ref <your-project-ref>
supabase secrets set VAPID_PRIVATE_KEY=<your-vapid-private-key> --project-ref <your-project-ref>
```

### Cron Jobs Setup

The following scheduled jobs keep data fresh and send notifications. Each uses `pg_cron` to call the corresponding Edge Function via `pg_net`.

#### 1. Notification sweep (every 15 minutes)

The sweep self-throttles per user (15 minutes between checks) and processes least-recently-checked users first.

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;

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
```

If you previously created the hourly job (`notify-new-content-hourly` at `5 * * * *`), replace it:

```sql
select cron.unschedule('notify-new-content-hourly');
-- then run the cron.schedule(...) block above
```

#### 2. Movie release sync (every 6 hours)

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;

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
```

#### 3. Watch provider sync (daily at 3 AM)

```sql
create extension if not exists pg_cron;
create extension if not exists pg_net;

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

### Cron Secret Setup

The cron jobs send an `x-cron-secret` header that must match the `cron_secret` stored in Supabase Vault.

1. Set the Edge Function secret:

```bash
supabase secrets set CRON_SECRET=<random-secret> --project-ref <your-project-ref>
```

2. Store the same value in Vault:

```sql
SELECT vault.create_secret('cron_secret', '<same-random-secret>');
```

3. Verify:

```sql
SELECT name FROM vault.secrets WHERE name = 'cron_secret';
```

### CI Secrets

The Android workflow builds on every push to `main`. Credentials are read from GitHub Secrets and restored at build time.

Add these under **Settings → Secrets and variables → Actions → New repository secret**:

| Secret | How to obtain it |
| --- | --- |
| `VITE_SUPABASE_URL` | Supabase → Project Settings → Data API |
| `VITE_SUPABASE_ANON_KEY` | Supabase → Project Settings → API Keys (publishable key, `sb_publishable_...`) |
| `SUPABASE_URL` | Same URL as `VITE_SUPABASE_URL` (used by the Storage upload step) |
| `SUPABASE_JWT_SECRET` | Supabase → Project Settings → API → JWT secret. Used to mint a short-lived `service_role` JWT for Storage upload. |
| `VITE_HCAPTCHA_SITE_KEY` | hCaptcha dashboard |
| `VITE_PUSH_VAPID_PUBLIC_KEY` | Supabase → Project Settings → API Keys → Web Push |
| `VITE_GOOGLE_WEB_CLIENT_ID` | Google Cloud Console → Credentials → the **Web application** client ID (`.apps.googleusercontent.com`) |
| `ANDROID_KEYSTORE_BASE64` | `base64 -w0 android/app/upload.keystore` |
| `ANDROID_KEYSTORE_PASSWORD` | Password protecting that keystore |
| `GOOGLE_SERVICES_JSON_B64` | `base64 -w0 android/app/google-services.json` |

Notes:

- `VITE_TMDB_API_KEY` is intentionally **not** a CI secret. The browser does not call TMDB directly; requests go through the `tmdb-proxy` edge function.
- `android/app/upload.keystore` and `android/app/google-services.json` are gitignored. The signing key is sensitive: anyone with it can sign APKs accepted as updates.
- The legacy `SUPABASE_SERVICE_ROLE_KEY` secret is no longer used by CI. The JWT-secret minting flow replaces it.
- The JWT secret can mint `service_role` tokens — treat it as highly sensitive and never expose it to client code.
- The build fails early with a `::error::` naming missing secrets instead of producing a misconfigured APK.

### Local Development

```bash
# 1. Clone the repository
git clone https://github.com/ph1lippus/trackist.git
cd trackist

# 2. Install dependencies
npm install

# 3. Configure environment
#    Create .env with the variables listed above

# 4. Set up Supabase
#    Run sql.sql and required migrations in your Supabase project

# 5. Start the development server
npm run dev

# 6. Open http://localhost:5173
```

## Available Scripts

| Script | Description |
| --- | --- |
| `npm run dev` | Start the Vite development server |
| `npm run build` | Type-check and build for production |
| `npm run lint` | Run ESLint |
| `npm run preview` | Preview the production build locally |

## Database Schema

Main tables used by the app include:

- **`watchlist`** — Movies and TV shows in a user's library, including status/progress metadata.
- **`watchlist_episodes`** — Watched episode records for TV progress tracking.
- **`rewatch_events`** — Timestamped rewatch history for movie rewatches, TV episode replays, and completed TV-show rewatch events. Users can remove mistaken entries through a secure RPC.
- **`profiles`** — User profile data and preferences.
- **`push_subscriptions`** — Web/native push subscription endpoints.
- **`notification_check_runs`** — Notification cron throttle/check tracking.
- **`user_follows` / `list_follows`** — Social follow relationships.
- **`lists` / `list_items`** — Custom user-created lists.
- **`user_sessions`** — Session tracking.
- **`user_mfa_backup_codes`** — MFA backup codes.
- **`auth_audit_log`** — Authentication/security event logging.
- **`blocked_ips`** — IP blocking for abuse/security controls.

The base schema is in [`sql.sql`](sql.sql). Incremental changes live in [`supabase/migrations/`](supabase/migrations/).

## Key Architecture Decisions

- **State management:** Zustand stores with selective state usage for predictable, lightweight state.
- **Caching:** TMDB responses are cached client-side with a 6-hour TTL to reduce API calls.
- **Episode progress model:** `current_episode` represents the last watched episode number in the current season (not just a count), which keeps "next episode" logic correct for out-of-order viewing. The progress fix/recalculation flow reconciles inconsistencies.
- **Rewatch model:** Rewatches are stored as separate timestamped events (`rewatch_events`) instead of overwriting original watch progress. TV full-rewatch actions can log episode replay events in bulk and record a show-level rewatch event; users can delete mistaken rewatch entries from Statistics.
- **Notifications:** Scheduled jobs handle new-content checks, movie release sync, and watch-provider sync. Movie notifications distinguish theatrical vs. digital releases.
- **Security:** Supabase RLS policies, MFA support, session tracking, audit logging, and IP blocking controls.

## Contributing

Contributions are welcome.

1. Fork the repository
2. Create a feature branch
3. Make your changes
4. Run `npm run lint` and `npm run build`
5. Open a pull request

## License

MIT — see [LICENSE](LICENSE).

## Author

Philipp (Ph1lippus) — [GitHub](https://github.com/ph1lippus)

---

This project is not affiliated with, endorsed by, or connected to TMDB, Supabase, or Vercel beyond using their public APIs and services.

**TMDB attribution:** This product uses the TMDB API but is not endorsed or certified by TMDB. Movie and TV data/images/metadata are sourced from [The Movie Database (TMDB)](https://www.themoviedb.org/).
