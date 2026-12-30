# Trackist

Track your movies and TV shows in one place. Trackist is a modern watchlist app built with React, TypeScript, and Supabase, with fast everyday tracking, privacy-conscious account controls, and a polished desktop/mobile experience.

> **This product uses the TMDB API but is not endorsed or certified by TMDB.**

## Features

- **Account & security** — Email/password sign-up and login, Google sign-in, password recovery, manual Google account linking/unlinking, optional TOTP two-factor authentication with backup codes, hCaptcha and breached-password (HIBP) checks, active session management, audit logging, IP blocking, and account deletion.
- **Discover** — TMDB-powered trending, search, and genre browsing for movies, TV shows, and people, plus cast/crew details and watch providers. TVmaze supplies accurate episode air schedules.
- **Personal watchlists** — Track titles as *planning*, *watching*, *paused*, *completed*, *dropped*, or *caught up*, with private or public profiles.
- **Episode tracking** — Mark individual episodes watched/unwatched and follow season and show progress.
- **Rewatch tracking** — Log rewatches without losing original progress:
  - **Movies:** log a rewatch from the movie detail page.
  - **TV episodes:** log an individual episode replay from the episode list.
  - **Finished TV shows:** use **Rewatch All Episodes** on a completed/caught-up show to record a full-show rewatch and log every previously watched episode in one action.
  - Rewatch counts appear in the UI, and individual rewatch entries can be removed from **Statistics** if logged by mistake.
- **Statistics** — Watch history insights: totals, runtime, status breakdowns, completion rates, and rewatch activity (movie rewatches, episode replays, completed TV rewatches, rewatched titles, and recent rewatch history).
- **Lists & social** — Create custom lists, follow users and lists, and browse profiles and watch activity.
- **Notifications** — Web and Android push notifications for new episodes, new seasons, and theatrical/digital movie releases, with per-device and per-preference controls.
- **Upcoming & progressive episode discovery** — Upcoming release calendar, newly available episode detection, and daily TV sync to surface shows worth continuing.
- **Responsive web + Android app** — Installable PWA and Capacitor-based Android app with in-app update checks.
- **External links** — Profile toggles to show quick links to Stremio (`stremio://` deep links for movies, series, and episodes), Letterboxd, and TMDB. These are plain links to external apps/sites.

## Screenshots

Click any screenshot to view it at full resolution.

### Discover & details

| | Desktop | Mobile |
| :--- | :--- | :--- |
| **Discover** | [![Discover on desktop](screenshots/DiscoverDesktop.png)](screenshots/DiscoverDesktop.png) | [![Discover on mobile](screenshots/DiscoverPhone.png)](screenshots/DiscoverPhone.png) |
| **Movie Details** | [![Movie details on desktop](screenshots/movieDetailDesktop.png)](screenshots/movieDetailDesktop.png) | [![Movie details on mobile](screenshots/movieDetailPhone.png)](screenshots/movieDetailPhone.png) |
| **TV Show Details** | [![TV show details on desktop](screenshots/tvShowDetailDesktop.png)](screenshots/tvShowDetailDesktop.png) | [![TV show details on mobile](screenshots/tvShowDetailPhone.png)](screenshots/tvShowDetailPhone.png) |

### Calendar, lists, profile & settings

| **Calendar** | **Lists** |
| :--- | :--- |
| [![Upcoming release calendar](screenshots/Callendar.png)](screenshots/Callendar.png) | [![Custom lists](screenshots/Lists.png)](screenshots/Lists.png) |

| **Profile** | **Settings** |
| :--- | :--- |
| [![User profile](screenshots/Profile.png)](screenshots/Profile.png) | [![Notification settings](screenshots/settings.png)](screenshots/settings.png) |

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, React Router 7, Zustand |
| **UI** | Bootstrap 5, Font Awesome, Lucide React, custom CSS |
| **Backend & Database** | Supabase (PostgreSQL, Auth, Edge Functions, Vault, pg_cron, pg_net, Storage) |
| **Data APIs** | [TMDB](https://www.themoviedb.org/documentation/api) for metadata, [TVmaze](https://www.tvmaze.com/api) for air schedules |
| **Deployment** | Vercel (Speed Insights & Analytics) |
| **Native** | Capacitor 8 (Android) + installable PWA |

## Quick Start

```bash
git clone https://github.com/ph1lippus/trackist.git
cd trackist
npm install
cp .env.example .env   # fill in your Supabase project URL and anon key
npm run dev
```

Open [http://localhost:5173](http://localhost:5173).

The app needs a Supabase backend and a TMDB API key. See **[setup.md](setup.md)** for the full configuration guide.

## Documentation

- [Setup & configuration](setup.md) — environment variables, database schema, Supabase Auth, Edge Functions, secrets, cron jobs, Android, and CI.

## License

MIT — see [LICENSE](LICENSE).

---

This project is not affiliated with, endorsed by, or connected to TMDB, Supabase, or Vercel beyond using their public APIs and services.

**TMDB attribution:** This product uses the TMDB API but is not endorsed or certified by TMDB. Movie and TV data, images, and metadata are sourced from [The Movie Database (TMDB)](https://www.themoviedb.org/).