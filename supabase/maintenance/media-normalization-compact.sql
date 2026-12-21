-- Run only after the media-normalization migration commits successfully.
-- These rewrites reclaim the physical storage of the removed metadata columns.
-- CLUSTER takes ACCESS EXCLUSIVE locks and needs temporary disk space; schedule
-- this during a maintenance window.
SET search_path = pg_catalog, public;

CLUSTER public.watchlist_entries USING watchlist_pkey;
CLUSTER public.list_item_entries USING list_items_pkey;
CLUSTER public.watched_episode_progress USING watchlist_episodes_pkey;

ANALYZE public.watchlist_entries;
ANALYZE public.list_item_entries;
ANALYZE public.watched_episode_progress;
