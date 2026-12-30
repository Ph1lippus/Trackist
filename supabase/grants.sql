-- Privileges for supabase/schema.sql
--
-- supabase/schema.sql was generated with pg_dump --no-privileges, so it creates
-- all tables, views, functions, triggers, and RLS policies but omits explicit
-- GRANT/REVOKE statements. Supabase's default privileges grant broad access to
-- anon/authenticated, so run this file right after schema.sql to restore the
-- intended least-privilege setup (matching supabase/migrations/).

-- ---------------------------------------------------------------------------
-- Tables: authenticated users read/write their own rows (RLS enforces scope);
-- anon gets read-only access to public data.
-- ---------------------------------------------------------------------------

REVOKE ALL ON TABLE public.auth_audit_log, public.blocked_ips,
  public.media_metadata_archive, public.notification_check_runs,
  public.push_subscriptions, public.user_mfa_backup_codes,
  public.user_sessions, public.rewatch_events
  FROM PUBLIC, anon;

REVOKE INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public FROM anon;

GRANT SELECT ON TABLE
  public.auth_audit_log,
  public.blocked_ips,
  public.list_follows,
  public.list_item_entries,
  public.lists,
  public.media_catalog,
  public.media_episodes,
  public.media_metadata_archive,
  public.notification_check_runs,
  public.profiles,
  public.push_subscriptions,
  public.rewatch_events,
  public.user_follows,
  public.user_mfa_backup_codes,
  public.user_sessions,
  public.watched_episode_progress,
  public.watchlist_entries
  TO authenticated;

GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO authenticated;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;

-- Rewatch events are read-only for authenticated users (writes go through RPCs).
REVOKE ALL ON TABLE public.rewatch_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.rewatch_events TO authenticated;
GRANT ALL PRIVILEGES ON TABLE public.rewatch_events TO service_role;

-- Media metadata archive is managed exclusively by service_role.
REVOKE ALL ON TABLE public.media_metadata_archive FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.media_catalog, public.media_episodes TO anon;
GRANT ALL PRIVILEGES ON TABLE
  public.media_catalog, public.media_episodes, public.media_metadata_archive
  TO service_role;

-- ---------------------------------------------------------------------------
-- Views (compatibility layer used by Edge Functions and the Data API)
-- ---------------------------------------------------------------------------

REVOKE ALL ON TABLE public.list_items, public.watchlist, public.watchlist_episodes
  FROM PUBLIC, anon, authenticated;

GRANT SELECT ON TABLE public.list_items, public.watchlist, public.watchlist_episodes TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
  public.list_items, public.watchlist, public.watchlist_episodes
  TO authenticated, service_role;

GRANT SELECT ON TABLE public.list_stats, public.user_follower_counts TO anon, authenticated;

-- ---------------------------------------------------------------------------
-- Functions: only the five RPCs used by the client are callable by users.
-- Trigger functions and admin helpers must not be callable directly.
-- ---------------------------------------------------------------------------

REVOKE ALL ON FUNCTION
  public._upsert_watched_episode(uuid, jsonb),
  public.watchlist_api_write(),
  public.list_items_api_write(),
  public.watchlist_episodes_api_write(),
  public.block_ip(text, text, integer),
  public.unblock_ip(text),
  public.get_email_by_username(text),
  public.hash_ip(text),
  public.is_ip_blocked(text),
  public.log_rewatch(uuid, integer, integer),
  public.log_tv_rewatch_completion(uuid),
  public.delete_rewatch_event(uuid),
  public.get_my_watch_statistics()
  FROM PUBLIC, anon, authenticated;

GRANT EXECUTE ON FUNCTION
  public.upsert_watched_episodes(uuid, jsonb),
  public.log_rewatch(uuid, integer, integer),
  public.log_tv_rewatch_completion(uuid),
  public.delete_rewatch_event(uuid),
  public.get_my_watch_statistics(),
  public.is_admin()
  TO authenticated, service_role;

GRANT EXECUTE ON FUNCTION
  public._upsert_watched_episode(uuid, jsonb),
  public.watchlist_api_write(),
  public.list_items_api_write(),
  public.watchlist_episodes_api_write(),
  public.block_ip(text, text, integer),
  public.unblock_ip(text),
  public.get_email_by_username(text),
  public.hash_ip(text),
  public.is_ip_blocked(text)
  TO service_role;
