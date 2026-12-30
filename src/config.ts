/**
 * Deployment configuration derived from Vite env vars.
 *
 * Defaults preserve the production deployment so existing builds behave the
 * same way, while forks can point every client-side URL at their own project
 * by setting VITE_SUPABASE_URL and (optionally) VITE_PUBLIC_APP_URL,
 * VITE_VERSION_MANIFEST_URL, and VITE_ANDROID_APK_URL.
 */
const env = (value?: string): string => value?.trim() ?? ''

export const SUPABASE_URL = env(import.meta.env.VITE_SUPABASE_URL)

export const PUBLIC_APP_URL = (
    env(import.meta.env.VITE_PUBLIC_APP_URL) || 'https://track1st.vercel.app'
).replace(/\/+$/, '')

export const PUSH_LOG_URL = `${SUPABASE_URL}/functions/v1/push-log`

export const VERSION_MANIFEST_URL =
    env(import.meta.env.VITE_VERSION_MANIFEST_URL) ||
    `${SUPABASE_URL}/storage/v1/object/public/app-manifests/version.json`

export const ANDROID_APK_URL =
    env(import.meta.env.VITE_ANDROID_APK_URL) || `${PUBLIC_APP_URL}/track1st.apk`

export const TRAKT_CLIENT_ID = env(import.meta.env.VITE_TRAKT_CLIENT_ID)

export const ALLOWED_AUTH_ORIGINS = [
    PUBLIC_APP_URL,
    'http://localhost:5173',
    'http://localhost:3000',
]
