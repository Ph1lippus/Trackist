BEGIN;

CREATE TABLE public.media_catalog (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  media_type text NOT NULL CHECK (media_type IN ('movie', 'tv')),
  tmdb_id integer,
  title text NOT NULL,
  poster_path text,
  overview text,
  vote_average real,
  release_date text,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT media_catalog_identity_key UNIQUE (media_type, tmdb_id)
);

CREATE TABLE public.media_episodes (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  media_catalog_id uuid NOT NULL
    REFERENCES public.media_catalog(id) ON DELETE RESTRICT,
  season_number integer NOT NULL,
  episode_number integer NOT NULL,
  tmdb_episode_id integer,
  title text,
  still_path text,
  overview text,
  vote_average real,
  air_date date,
  runtime integer,
  created_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  updated_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  CONSTRAINT media_episodes_identity_key
    UNIQUE (media_catalog_id, season_number, episode_number)
);

CREATE TABLE public.media_metadata_archive (
  source_relation text NOT NULL
    CHECK (source_relation IN ('watchlist', 'list_items', 'watchlist_episodes')),
  source_row_id uuid NOT NULL,
  media_catalog_id uuid REFERENCES public.media_catalog(id) ON DELETE RESTRICT,
  media_episode_id uuid REFERENCES public.media_episodes(id) ON DELETE RESTRICT,
  metadata jsonb NOT NULL,
  archived_at timestamptz NOT NULL DEFAULT pg_catalog.now(),
  PRIMARY KEY (source_relation, source_row_id)
);

ALTER TABLE public.media_catalog ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_episodes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.media_metadata_archive ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Public can read media catalog"
  ON public.media_catalog FOR SELECT TO public USING (true);
CREATE POLICY "Public can read media episodes"
  ON public.media_episodes FOR SELECT TO public USING (true);
CREATE POLICY "Service role manages media metadata archive"
  ON public.media_metadata_archive
  FOR ALL TO service_role USING (true) WITH CHECK (true);

GRANT SELECT ON public.media_catalog, public.media_episodes TO anon, authenticated;
GRANT ALL PRIVILEGES ON public.media_catalog, public.media_episodes TO service_role;
GRANT ALL PRIVILEGES ON public.media_metadata_archive TO service_role;

ALTER TABLE public.watchlist ADD COLUMN media_catalog_id uuid;
ALTER TABLE public.list_items ADD COLUMN media_catalog_id uuid;
ALTER TABLE public.watchlist_episodes ADD COLUMN media_episode_id uuid;

WITH media_candidates AS (
  SELECT
    media_type,
    tmdb_id,
    title,
    poster_path,
    overview,
    vote_average,
    NULL::text AS release_date,
    updated_at AS source_updated_at,
    id AS source_id,
    (CASE WHEN title IS NOT NULL THEN 1 ELSE 0 END
      + CASE WHEN poster_path IS NOT NULL THEN 1 ELSE 0 END
      + CASE WHEN overview IS NOT NULL THEN 1 ELSE 0 END
      + CASE WHEN vote_average IS NOT NULL THEN 1 ELSE 0 END) AS completeness
  FROM public.watchlist
  WHERE tmdb_id IS NOT NULL

  UNION ALL

  SELECT
    media_type,
    tmdb_id,
    title,
    poster_path,
    overview,
    vote_average,
    release_date,
    added_at AS source_updated_at,
    id AS source_id,
    (CASE WHEN title IS NOT NULL THEN 1 ELSE 0 END
      + CASE WHEN poster_path IS NOT NULL THEN 1 ELSE 0 END
      + CASE WHEN overview IS NOT NULL THEN 1 ELSE 0 END
      + CASE WHEN vote_average IS NOT NULL THEN 1 ELSE 0 END
      + CASE WHEN release_date IS NOT NULL THEN 1 ELSE 0 END) AS completeness
  FROM public.list_items
),
preferred_media AS (
  SELECT DISTINCT ON (media_type, tmdb_id)
    media_type,
    tmdb_id,
    title,
    poster_path,
    overview,
    vote_average,
    release_date
  FROM media_candidates
  ORDER BY
    media_type,
    tmdb_id,
    completeness DESC,
    source_updated_at DESC NULLS LAST,
    source_id
)
INSERT INTO public.media_catalog (
  media_type,
  tmdb_id,
  title,
  poster_path,
  overview,
  vote_average,
  release_date
)
SELECT
  media_type,
  tmdb_id,
  title,
  poster_path,
  overview,
  vote_average,
  COALESCE(
    release_date,
    (
      SELECT mc.release_date
      FROM media_candidates mc
      WHERE mc.media_type = pm.media_type
        AND mc.tmdb_id = pm.tmdb_id
        AND mc.release_date IS NOT NULL
      ORDER BY mc.source_updated_at DESC NULLS LAST, mc.source_id
      LIMIT 1
    )
  )
FROM preferred_media pm;

ALTER TABLE public.media_catalog ADD COLUMN migration_watchlist_row_id uuid;

INSERT INTO public.media_catalog (
  media_type,
  tmdb_id,
  title,
  poster_path,
  overview,
  vote_average,
  migration_watchlist_row_id
)
SELECT
  media_type,
  NULL,
  title,
  poster_path,
  overview,
  vote_average,
  id
FROM public.watchlist
WHERE tmdb_id IS NULL;

UPDATE public.watchlist AS w
SET media_catalog_id = m.id
FROM public.media_catalog AS m
WHERE w.tmdb_id IS NOT NULL
  AND m.media_type = w.media_type
  AND m.tmdb_id = w.tmdb_id;

UPDATE public.watchlist AS w
SET media_catalog_id = m.id
FROM public.media_catalog AS m
WHERE w.tmdb_id IS NULL
  AND m.migration_watchlist_row_id = w.id;

ALTER TABLE public.media_catalog DROP COLUMN migration_watchlist_row_id;

UPDATE public.list_items AS li
SET media_catalog_id = m.id
FROM public.media_catalog AS m
WHERE m.media_type = li.media_type
  AND m.tmdb_id = li.tmdb_id;

WITH episode_candidates AS (
  SELECT
    w.media_catalog_id,
    e.season_number,
    e.episode_number,
    e.tmdb_episode_id,
    e.title,
    e.still_path,
    e.overview,
    e.vote_average,
    e.air_date,
    e.runtime,
    e.updated_at AS source_updated_at,
    e.id AS source_id,
    (CASE WHEN e.tmdb_episode_id IS NOT NULL THEN 1 ELSE 0 END
      + CASE WHEN e.title IS NOT NULL THEN 1 ELSE 0 END
      + CASE WHEN e.still_path IS NOT NULL THEN 1 ELSE 0 END
      + CASE WHEN e.overview IS NOT NULL THEN 1 ELSE 0 END
      + CASE WHEN e.vote_average IS NOT NULL THEN 1 ELSE 0 END
      + CASE WHEN e.air_date IS NOT NULL THEN 1 ELSE 0 END
      + CASE WHEN e.runtime IS NOT NULL THEN 1 ELSE 0 END) AS completeness
  FROM public.watchlist_episodes AS e
  JOIN public.watchlist AS w ON w.id = e.watchlist_id
),
preferred_episodes AS (
  SELECT DISTINCT ON (media_catalog_id, season_number, episode_number)
    media_catalog_id,
    season_number,
    episode_number,
    tmdb_episode_id,
    title,
    still_path,
    overview,
    vote_average,
    air_date,
    runtime
  FROM episode_candidates
  ORDER BY
    media_catalog_id,
    season_number,
    episode_number,
    completeness DESC,
    source_updated_at DESC NULLS LAST,
    source_id
)
INSERT INTO public.media_episodes (
  media_catalog_id,
  season_number,
  episode_number,
  tmdb_episode_id,
  title,
  still_path,
  overview,
  vote_average,
  air_date,
  runtime
)
SELECT
  media_catalog_id,
  season_number,
  episode_number,
  tmdb_episode_id,
  title,
  still_path,
  overview,
  vote_average,
  air_date,
  runtime
FROM preferred_episodes;

UPDATE public.watchlist_episodes AS e
SET media_episode_id = me.id
FROM public.watchlist AS w,
     public.media_episodes AS me
WHERE w.id = e.watchlist_id
  AND me.media_catalog_id = w.media_catalog_id
  AND me.season_number = e.season_number
  AND me.episode_number = e.episode_number;

INSERT INTO public.media_metadata_archive (
  source_relation,
  source_row_id,
  media_catalog_id,
  metadata
)
SELECT
  'watchlist',
  w.id,
  w.media_catalog_id,
  pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
    'title', CASE WHEN w.title IS DISTINCT FROM m.title THEN w.title END,
    'poster_path', CASE WHEN w.poster_path IS DISTINCT FROM m.poster_path THEN w.poster_path END,
    'overview', CASE WHEN w.overview IS DISTINCT FROM m.overview THEN w.overview END,
    'vote_average', CASE WHEN w.vote_average IS DISTINCT FROM m.vote_average THEN w.vote_average END
  ))
FROM public.watchlist AS w
JOIN public.media_catalog AS m ON m.id = w.media_catalog_id
WHERE (w.title IS NOT NULL AND w.title IS DISTINCT FROM m.title)
   OR (w.poster_path IS NOT NULL AND w.poster_path IS DISTINCT FROM m.poster_path)
   OR (w.overview IS NOT NULL AND w.overview IS DISTINCT FROM m.overview)
   OR (w.vote_average IS NOT NULL AND w.vote_average IS DISTINCT FROM m.vote_average);

INSERT INTO public.media_metadata_archive (
  source_relation,
  source_row_id,
  media_catalog_id,
  metadata
)
SELECT
  'list_items',
  li.id,
  li.media_catalog_id,
  pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
    'title', CASE WHEN li.title IS DISTINCT FROM m.title THEN li.title END,
    'poster_path', CASE WHEN li.poster_path IS DISTINCT FROM m.poster_path THEN li.poster_path END,
    'overview', CASE WHEN li.overview IS DISTINCT FROM m.overview THEN li.overview END,
    'vote_average', CASE WHEN li.vote_average IS DISTINCT FROM m.vote_average THEN li.vote_average END,
    'release_date', CASE WHEN li.release_date IS NOT NULL AND li.release_date IS DISTINCT FROM m.release_date THEN li.release_date END
  ))
FROM public.list_items AS li
JOIN public.media_catalog AS m ON m.id = li.media_catalog_id
WHERE (li.title IS NOT NULL AND li.title IS DISTINCT FROM m.title)
   OR (li.poster_path IS NOT NULL AND li.poster_path IS DISTINCT FROM m.poster_path)
   OR (li.overview IS NOT NULL AND li.overview IS DISTINCT FROM m.overview)
   OR (li.vote_average IS NOT NULL AND li.vote_average IS DISTINCT FROM m.vote_average)
   OR (li.release_date IS NOT NULL AND li.release_date IS DISTINCT FROM m.release_date);

INSERT INTO public.media_metadata_archive (
  source_relation,
  source_row_id,
  media_episode_id,
  metadata
)
SELECT
  'watchlist_episodes',
  e.id,
  e.media_episode_id,
  pg_catalog.jsonb_strip_nulls(pg_catalog.jsonb_build_object(
    'tmdb_episode_id', CASE WHEN e.tmdb_episode_id IS DISTINCT FROM me.tmdb_episode_id THEN e.tmdb_episode_id END,
    'title', CASE WHEN e.title IS DISTINCT FROM me.title THEN e.title END,
    'still_path', CASE WHEN e.still_path IS DISTINCT FROM me.still_path THEN e.still_path END,
    'overview', CASE WHEN e.overview IS DISTINCT FROM me.overview THEN e.overview END,
    'vote_average', CASE WHEN e.vote_average IS DISTINCT FROM me.vote_average THEN e.vote_average END,
    'air_date', CASE WHEN e.air_date IS DISTINCT FROM me.air_date THEN e.air_date END,
    'runtime', CASE WHEN e.runtime IS DISTINCT FROM me.runtime THEN e.runtime END
  ))
FROM public.watchlist_episodes AS e
JOIN public.media_episodes AS me ON me.id = e.media_episode_id
WHERE (e.tmdb_episode_id IS NOT NULL AND e.tmdb_episode_id IS DISTINCT FROM me.tmdb_episode_id)
   OR (e.title IS NOT NULL AND e.title IS DISTINCT FROM me.title)
   OR (e.still_path IS NOT NULL AND e.still_path IS DISTINCT FROM me.still_path)
   OR (e.overview IS NOT NULL AND e.overview IS DISTINCT FROM me.overview)
   OR (e.vote_average IS NOT NULL AND e.vote_average IS DISTINCT FROM me.vote_average)
   OR (e.air_date IS NOT NULL AND e.air_date IS DISTINCT FROM me.air_date)
   OR (e.runtime IS NOT NULL AND e.runtime IS DISTINCT FROM me.runtime);

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.watchlist WHERE media_catalog_id IS NULL) THEN
    RAISE EXCEPTION 'Media normalization left watchlist rows unmapped';
  END IF;
  IF EXISTS (SELECT 1 FROM public.list_items WHERE media_catalog_id IS NULL) THEN
    RAISE EXCEPTION 'Media normalization left list items unmapped';
  END IF;
  IF EXISTS (SELECT 1 FROM public.watchlist_episodes WHERE media_episode_id IS NULL) THEN
    RAISE EXCEPTION 'Media normalization left watched episodes unmapped';
  END IF;
END
$$;

ALTER TABLE public.watchlist
  ALTER COLUMN media_catalog_id SET NOT NULL,
  ADD CONSTRAINT watchlist_media_catalog_id_fkey
    FOREIGN KEY (media_catalog_id) REFERENCES public.media_catalog(id) ON DELETE RESTRICT;
ALTER TABLE public.list_items
  ALTER COLUMN media_catalog_id SET NOT NULL,
  ADD CONSTRAINT list_items_media_catalog_id_fkey
    FOREIGN KEY (media_catalog_id) REFERENCES public.media_catalog(id) ON DELETE RESTRICT;
ALTER TABLE public.watchlist_episodes
  ALTER COLUMN media_episode_id SET NOT NULL,
  ADD CONSTRAINT watchlist_episodes_media_episode_id_fkey
    FOREIGN KEY (media_episode_id) REFERENCES public.media_episodes(id) ON DELETE RESTRICT;

ALTER TABLE public.watchlist DROP CONSTRAINT IF EXISTS unique_user_media;
ALTER TABLE public.list_items DROP CONSTRAINT IF EXISTS unique_list_item;
ALTER TABLE public.watchlist_episodes DROP CONSTRAINT IF EXISTS unique_episode;
ALTER TABLE public.watchlist DROP CONSTRAINT IF EXISTS watchlist_media_type_check;
ALTER TABLE public.list_items DROP CONSTRAINT IF EXISTS list_items_media_type_check;

DROP INDEX IF EXISTS public.idx_watchlist_media_type;
DROP INDEX IF EXISTS public.idx_watchlist_next_air_due;
DROP INDEX IF EXISTS public.idx_watchlist_next_air_at;
DROP INDEX IF EXISTS public.idx_watchlist_digital_release;
DROP INDEX IF EXISTS public.idx_watchlist_user_media_next;
DROP INDEX IF EXISTS public.idx_watchlist_tmdb;
DROP INDEX IF EXISTS public.idx_list_items_tmdb_id;

DROP TRIGGER IF EXISTS trg_set_tv_show_defaults ON public.watchlist;
DROP TRIGGER IF EXISTS trg_prevent_duplicate_episodes ON public.watchlist_episodes;

ALTER TABLE public.watchlist RENAME TO watchlist_entries;
ALTER TABLE public.list_items RENAME TO list_item_entries;
ALTER TABLE public.watchlist_episodes RENAME TO watched_episode_progress;

ALTER TABLE public.watchlist_entries
  DROP COLUMN media_type,
  DROP COLUMN tmdb_id,
  DROP COLUMN title,
  DROP COLUMN poster_path,
  DROP COLUMN overview,
  DROP COLUMN vote_average;
ALTER TABLE public.list_item_entries
  DROP COLUMN media_type,
  DROP COLUMN tmdb_id,
  DROP COLUMN title,
  DROP COLUMN poster_path,
  DROP COLUMN overview,
  DROP COLUMN release_date,
  DROP COLUMN vote_average;
ALTER TABLE public.watched_episode_progress
  DROP COLUMN season_number,
  DROP COLUMN episode_number,
  DROP COLUMN tmdb_episode_id,
  DROP COLUMN title,
  DROP COLUMN still_path,
  DROP COLUMN overview,
  DROP COLUMN vote_average,
  DROP COLUMN air_date,
  DROP COLUMN runtime;

ALTER TABLE public.watchlist_entries
  ADD CONSTRAINT watchlist_unique_user_media_catalog
    UNIQUE (user_id, media_catalog_id);
ALTER TABLE public.list_item_entries
  ADD CONSTRAINT list_items_unique_list_media_catalog
    UNIQUE (list_id, media_catalog_id);
ALTER TABLE public.watched_episode_progress
  ADD CONSTRAINT watched_episode_progress_unique_episode
    UNIQUE (watchlist_id, media_episode_id);

CREATE INDEX idx_watchlist_entries_media_catalog_id
  ON public.watchlist_entries (media_catalog_id);
CREATE INDEX idx_list_item_entries_media_catalog_id
  ON public.list_item_entries (media_catalog_id);
CREATE INDEX idx_watched_episode_progress_media_episode_id
  ON public.watched_episode_progress (media_episode_id);
CREATE INDEX idx_watchlist_entries_user_next_air_at
  ON public.watchlist_entries (user_id, next_air_at)
  WHERE next_air_at IS NOT NULL;
CREATE INDEX idx_watchlist_entries_user_digital_release
  ON public.watchlist_entries (user_id, digital_release_date)
  WHERE digital_release_date IS NOT NULL;

CREATE VIEW public.watchlist WITH (security_invoker = true) AS
SELECT
  w.id,
  w.user_id,
  m.media_type,
  m.tmdb_id,
  w.media_catalog_id,
  m.title,
  m.poster_path,
  m.overview,
  w.release_date,
  m.vote_average,
  w.total_seasons,
  w.total_episodes,
  w.current_season,
  w.current_episode,
  w.status,
  w.started_watching_at,
  w.completed_at,
  w.last_watched_at,
  w.added_at,
  w.updated_at,
  w.last_season_number,
  w.last_season_check,
  w.watched_episodes_count,
  w.next_season_number,
  w.next_episode_number,
  w.next_air_at,
  w.last_notified_ref,
  w.digital_release_date,
  w.last_movie_notified_ref,
  w.watch_providers,
  w.last_provider_sync
FROM public.watchlist_entries AS w
JOIN public.media_catalog AS m ON m.id = w.media_catalog_id;

CREATE VIEW public.list_items WITH (security_invoker = true) AS
SELECT
  li.id,
  li.list_id,
  m.media_type,
  m.tmdb_id,
  li.media_catalog_id,
  m.title,
  m.poster_path,
  m.overview,
  m.release_date,
  m.vote_average,
  li.added_at,
  li.watched_at,
  li.position
FROM public.list_item_entries AS li
JOIN public.media_catalog AS m ON m.id = li.media_catalog_id;

CREATE VIEW public.watchlist_episodes WITH (security_invoker = true) AS
SELECT
  p.id,
  p.watchlist_id,
  e.media_catalog_id,
  e.season_number,
  e.episode_number,
  e.tmdb_episode_id,
  e.title,
  e.still_path,
  e.overview,
  e.vote_average,
  e.air_date,
  e.runtime,
  p.created_at,
  p.updated_at,
  p.media_episode_id
FROM public.watched_episode_progress AS p
JOIN public.media_episodes AS e ON e.id = p.media_episode_id;

CREATE OR REPLACE FUNCTION public.check_list_completion()
RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $function$
DECLARE
  total_items integer;
  watched_items integer;
BEGIN
  SELECT count(*) INTO total_items
  FROM public.list_items
  WHERE list_id = NEW.list_id;

  SELECT count(*) INTO watched_items
  FROM public.list_items
  WHERE list_id = NEW.list_id
    AND watched_at IS NOT NULL;

  IF total_items > 0 AND total_items = watched_items THEN
    UPDATE public.lists
    SET completed_at = pg_catalog.now()
    WHERE id = NEW.list_id
      AND completed_at IS NULL;
  END IF;

  RETURN NEW;
END;
$function$;

GRANT SELECT, INSERT, UPDATE, DELETE
  ON public.watchlist_entries, public.list_item_entries, public.watched_episode_progress
  TO authenticated, service_role;
GRANT SELECT
  ON public.watchlist_entries, public.list_item_entries, public.watched_episode_progress
  TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.watchlist TO authenticated, service_role;
GRANT SELECT ON public.watchlist TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.list_items TO authenticated, service_role;
GRANT SELECT ON public.list_items TO anon;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.watchlist_episodes TO authenticated, service_role;
GRANT SELECT ON public.watchlist_episodes TO anon;

CREATE FUNCTION public.watchlist_api_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_is_service boolean := COALESCE(auth.role() = 'service_role', false);
  v_catalog_id uuid;
  v_entry_id uuid;
  v_status text;
  v_total_seasons integer;
  v_total_episodes integer;
  v_current_season integer;
  v_current_episode integer;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NOT v_is_service AND v_user_id IS DISTINCT FROM NEW.user_id THEN
      RAISE EXCEPTION 'Cannot add a watchlist row for another user'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.media_type NOT IN ('movie', 'tv') OR NEW.title IS NULL THEN
      RAISE EXCEPTION 'Invalid media identity for watchlist row'
        USING ERRCODE = '23514';
    END IF;

    INSERT INTO public.media_catalog (
      media_type, tmdb_id, title, poster_path, overview, vote_average
    )
    VALUES (
      NEW.media_type, NEW.tmdb_id, NEW.title, NEW.poster_path, NEW.overview, NEW.vote_average
    )
    ON CONFLICT (media_type, tmdb_id) DO UPDATE SET
      title = CASE
        WHEN v_is_service OR public.media_catalog.title IS NULL OR public.media_catalog.title = ''
          THEN EXCLUDED.title
        ELSE public.media_catalog.title
      END,
      poster_path = CASE
        WHEN v_is_service OR public.media_catalog.poster_path IS NULL
          THEN EXCLUDED.poster_path
        ELSE public.media_catalog.poster_path
      END,
      overview = CASE
        WHEN v_is_service OR public.media_catalog.overview IS NULL
          THEN EXCLUDED.overview
        ELSE public.media_catalog.overview
      END,
      vote_average = CASE
        WHEN v_is_service OR public.media_catalog.vote_average IS NULL
          THEN EXCLUDED.vote_average
        ELSE public.media_catalog.vote_average
      END,
      updated_at = CASE
        WHEN v_is_service THEN pg_catalog.now()
        ELSE public.media_catalog.updated_at
      END
    RETURNING id INTO v_catalog_id;

    v_status := COALESCE(NEW.status, 'planning');
    v_total_seasons := COALESCE(NEW.total_seasons, 1);
    v_total_episodes := COALESCE(NEW.total_episodes, 0);
    v_current_season := COALESCE(NEW.current_season, 1);
    v_current_episode := COALESCE(NEW.current_episode, 0);

    IF NEW.media_type = 'tv' THEN
      v_total_seasons := GREATEST(v_total_seasons, 1);
      v_total_episodes := GREATEST(v_total_episodes, 0);
      v_current_season := GREATEST(v_current_season, 1);
      v_current_episode := GREATEST(v_current_episode, 0);
      IF v_status = 'watching' AND v_current_episode = 0 THEN
        v_current_episode := 1;
      END IF;
      IF v_total_episodes > 0 AND v_current_episode >= v_total_episodes THEN
        v_status := 'completed';
      END IF;
    END IF;

    INSERT INTO public.watchlist_entries (
      id, user_id, media_catalog_id, release_date,
      total_seasons, total_episodes, current_season, current_episode,
      status, started_watching_at, completed_at, last_watched_at,
      added_at, updated_at, last_season_number, last_season_check,
      watched_episodes_count, next_season_number, next_episode_number,
      next_air_at, last_notified_ref, digital_release_date,
      last_movie_notified_ref, watch_providers, last_provider_sync
    )
    VALUES (
      COALESCE(NEW.id, pg_catalog.gen_random_uuid()),
      NEW.user_id,
      v_catalog_id,
      NEW.release_date,
      v_total_seasons,
      v_total_episodes,
      v_current_season,
      v_current_episode,
      v_status,
      NEW.started_watching_at,
      CASE
        WHEN NEW.media_type = 'tv' AND v_status = 'completed'
          THEN COALESCE(NEW.completed_at, pg_catalog.now())
        ELSE NEW.completed_at
      END,
      NEW.last_watched_at,
      COALESCE(NEW.added_at, pg_catalog.now()),
      COALESCE(NEW.updated_at, pg_catalog.now()),
      NEW.last_season_number,
      NEW.last_season_check,
      COALESCE(NEW.watched_episodes_count, 0),
      NEW.next_season_number,
      NEW.next_episode_number,
      NEW.next_air_at,
      NEW.last_notified_ref,
      NEW.digital_release_date,
      NEW.last_movie_notified_ref,
      COALESCE(NEW.watch_providers, '{}'::jsonb),
      NEW.last_provider_sync
    )
    RETURNING id INTO v_entry_id;

    SELECT w.* INTO NEW FROM public.watchlist AS w WHERE w.id = v_entry_id;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NOT v_is_service AND (
      v_user_id IS DISTINCT FROM OLD.user_id
      OR NEW.user_id IS DISTINCT FROM OLD.user_id
    ) THEN
      RAISE EXCEPTION 'Cannot update another user''s watchlist row'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.media_type IS DISTINCT FROM OLD.media_type
       OR NEW.tmdb_id IS DISTINCT FROM OLD.tmdb_id
       OR NEW.media_catalog_id IS DISTINCT FROM OLD.media_catalog_id THEN
      RAISE EXCEPTION 'Media identity cannot be changed through the watchlist view'
        USING ERRCODE = '23514';
    END IF;
    IF NOT v_is_service AND (
      NEW.title IS DISTINCT FROM OLD.title
      OR NEW.poster_path IS DISTINCT FROM OLD.poster_path
      OR NEW.overview IS DISTINCT FROM OLD.overview
      OR NEW.vote_average IS DISTINCT FROM OLD.vote_average
    ) THEN
      RAISE EXCEPTION 'Shared media metadata must be updated by a trusted service'
        USING ERRCODE = '42501';
    END IF;

    IF v_is_service THEN
      UPDATE public.media_catalog
      SET title = NEW.title,
          poster_path = NEW.poster_path,
          overview = NEW.overview,
          vote_average = NEW.vote_average,
          updated_at = pg_catalog.now()
      WHERE id = OLD.media_catalog_id;
    END IF;

    UPDATE public.watchlist_entries
    SET release_date = NEW.release_date,
        total_seasons = NEW.total_seasons,
        total_episodes = NEW.total_episodes,
        current_season = NEW.current_season,
        current_episode = NEW.current_episode,
        status = NEW.status,
        started_watching_at = NEW.started_watching_at,
        completed_at = NEW.completed_at,
        last_watched_at = NEW.last_watched_at,
        added_at = NEW.added_at,
        updated_at = NEW.updated_at,
        last_season_number = NEW.last_season_number,
        last_season_check = NEW.last_season_check,
        watched_episodes_count = NEW.watched_episodes_count,
        next_season_number = NEW.next_season_number,
        next_episode_number = NEW.next_episode_number,
        next_air_at = NEW.next_air_at,
        last_notified_ref = NEW.last_notified_ref,
        digital_release_date = NEW.digital_release_date,
        last_movie_notified_ref = NEW.last_movie_notified_ref,
        watch_providers = NEW.watch_providers,
        last_provider_sync = NEW.last_provider_sync
    WHERE id = OLD.id;

    SELECT w.* INTO NEW FROM public.watchlist AS w WHERE w.id = OLD.id;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    IF NOT v_is_service AND v_user_id IS DISTINCT FROM OLD.user_id THEN
      RAISE EXCEPTION 'Cannot delete another user''s watchlist row'
        USING ERRCODE = '42501';
    END IF;
    DELETE FROM public.watchlist_entries WHERE id = OLD.id;
    RETURN OLD;
  END IF;

  RETURN NULL;
END;
$function$;

CREATE TRIGGER watchlist_api_write_trigger
INSTEAD OF INSERT OR UPDATE OR DELETE ON public.watchlist
FOR EACH ROW EXECUTE FUNCTION public.watchlist_api_write();

CREATE FUNCTION public.list_items_api_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_is_service boolean := COALESCE(auth.role() = 'service_role', false);
  v_catalog_id uuid;
  v_item_id uuid;
  v_list_id uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.media_type NOT IN ('movie', 'tv') OR NEW.tmdb_id IS NULL OR NEW.title IS NULL THEN
      RAISE EXCEPTION 'Invalid media identity for list item'
        USING ERRCODE = '23514';
    END IF;
    IF NOT v_is_service AND NOT EXISTS (
      SELECT 1 FROM public.lists AS l
      WHERE l.id = NEW.list_id AND l.user_id = v_user_id
    ) THEN
      RAISE EXCEPTION 'Cannot add items to another user''s list'
        USING ERRCODE = '42501';
    END IF;

    INSERT INTO public.media_catalog (
      media_type, tmdb_id, title, poster_path, overview, vote_average, release_date
    )
    VALUES (
      NEW.media_type, NEW.tmdb_id, NEW.title, NEW.poster_path,
      NEW.overview, NEW.vote_average, NEW.release_date
    )
    ON CONFLICT (media_type, tmdb_id) DO UPDATE SET
      title = CASE
        WHEN v_is_service OR public.media_catalog.title IS NULL OR public.media_catalog.title = ''
          THEN EXCLUDED.title
        ELSE public.media_catalog.title
      END,
      poster_path = CASE
        WHEN v_is_service OR public.media_catalog.poster_path IS NULL
          THEN EXCLUDED.poster_path
        ELSE public.media_catalog.poster_path
      END,
      overview = CASE
        WHEN v_is_service OR public.media_catalog.overview IS NULL
          THEN EXCLUDED.overview
        ELSE public.media_catalog.overview
      END,
      vote_average = CASE
        WHEN v_is_service OR public.media_catalog.vote_average IS NULL
          THEN EXCLUDED.vote_average
        ELSE public.media_catalog.vote_average
      END,
      release_date = CASE
        WHEN v_is_service OR public.media_catalog.release_date IS NULL
          THEN EXCLUDED.release_date
        ELSE public.media_catalog.release_date
      END,
      updated_at = CASE
        WHEN v_is_service THEN pg_catalog.now()
        ELSE public.media_catalog.updated_at
      END
    RETURNING id INTO v_catalog_id;

    INSERT INTO public.list_item_entries (
      id, list_id, media_catalog_id, added_at, watched_at, position
    )
    VALUES (
      COALESCE(NEW.id, pg_catalog.gen_random_uuid()),
      NEW.list_id,
      v_catalog_id,
      COALESCE(NEW.added_at, pg_catalog.now()),
      NEW.watched_at,
      NEW.position
    )
    RETURNING id INTO v_item_id;

    SELECT li.* INTO NEW FROM public.list_items AS li WHERE li.id = v_item_id;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NOT v_is_service AND NOT EXISTS (
      SELECT 1 FROM public.lists AS l
      WHERE l.id = OLD.list_id AND l.user_id = v_user_id
    ) THEN
      RAISE EXCEPTION 'Cannot update another user''s list item'
        USING ERRCODE = '42501';
    END IF;
    IF NEW.list_id IS DISTINCT FROM OLD.list_id
       OR NEW.media_catalog_id IS DISTINCT FROM OLD.media_catalog_id
       OR NEW.media_type IS DISTINCT FROM OLD.media_type
       OR NEW.tmdb_id IS DISTINCT FROM OLD.tmdb_id THEN
      RAISE EXCEPTION 'List item identity cannot be changed through the view'
        USING ERRCODE = '23514';
    END IF;
    IF NOT v_is_service AND (
      NEW.title IS DISTINCT FROM OLD.title
      OR NEW.poster_path IS DISTINCT FROM OLD.poster_path
      OR NEW.overview IS DISTINCT FROM OLD.overview
      OR NEW.release_date IS DISTINCT FROM OLD.release_date
      OR NEW.vote_average IS DISTINCT FROM OLD.vote_average
    ) THEN
      RAISE EXCEPTION 'Shared media metadata must be updated by a trusted service'
        USING ERRCODE = '42501';
    END IF;

    IF v_is_service THEN
      UPDATE public.media_catalog
      SET title = NEW.title,
          poster_path = NEW.poster_path,
          overview = NEW.overview,
          release_date = NEW.release_date,
          vote_average = NEW.vote_average,
          updated_at = pg_catalog.now()
      WHERE id = OLD.media_catalog_id;
    END IF;

    UPDATE public.list_item_entries
    SET watched_at = NEW.watched_at,
        position = NEW.position
    WHERE id = OLD.id;

    SELECT li.* INTO NEW FROM public.list_items AS li WHERE li.id = OLD.id;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    IF NOT v_is_service AND NOT EXISTS (
      SELECT 1 FROM public.lists AS l
      WHERE l.id = OLD.list_id AND l.user_id = v_user_id
    ) THEN
      RAISE EXCEPTION 'Cannot delete another user''s list item'
        USING ERRCODE = '42501';
    END IF;
    DELETE FROM public.list_item_entries WHERE id = OLD.id;
    RETURN OLD;
  END IF;

  RETURN NULL;
END;
$function$;

CREATE TRIGGER list_items_api_write_trigger
INSTEAD OF INSERT OR UPDATE OR DELETE ON public.list_items
FOR EACH ROW EXECUTE FUNCTION public.list_items_api_write();

CREATE FUNCTION public._upsert_watched_episode(
  p_watchlist_id uuid,
  p_episode jsonb
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_is_service boolean := COALESCE(auth.role() = 'service_role', false);
  v_media_catalog_id uuid;
  v_media_episode_id uuid;
  v_progress_id uuid;
  v_season_number integer;
  v_episode_number integer;
BEGIN
  IF pg_catalog.jsonb_typeof(p_episode) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Episode payload must be a JSON object'
      USING ERRCODE = '22023';
  END IF;

  v_season_number := NULLIF(p_episode ->> 'season_number', '')::integer;
  v_episode_number := NULLIF(p_episode ->> 'episode_number', '')::integer;
  IF v_season_number IS NULL OR v_episode_number IS NULL
     OR v_season_number < 0 OR v_episode_number < 0 THEN
    RAISE EXCEPTION 'Episode season and episode numbers are required and non-negative'
      USING ERRCODE = '22023';
  END IF;

  SELECT w.media_catalog_id
  INTO v_media_catalog_id
  FROM public.watchlist_entries AS w
  WHERE w.id = p_watchlist_id
    AND (v_is_service OR w.user_id = v_user_id);

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Watchlist row not found or access denied'
      USING ERRCODE = '42501';
  END IF;

  INSERT INTO public.media_episodes (
    media_catalog_id,
    season_number,
    episode_number,
    tmdb_episode_id,
    title,
    still_path,
    overview,
    vote_average,
    air_date,
    runtime
  )
  VALUES (
    v_media_catalog_id,
    v_season_number,
    v_episode_number,
    NULLIF(p_episode ->> 'tmdb_episode_id', '')::integer,
    p_episode ->> 'title',
    p_episode ->> 'still_path',
    p_episode ->> 'overview',
    NULLIF(p_episode ->> 'vote_average', '')::real,
    NULLIF(p_episode ->> 'air_date', '')::date,
    NULLIF(p_episode ->> 'runtime', '')::integer
  )
  ON CONFLICT (media_catalog_id, season_number, episode_number) DO UPDATE SET
    tmdb_episode_id = COALESCE(EXCLUDED.tmdb_episode_id, public.media_episodes.tmdb_episode_id),
    title = COALESCE(EXCLUDED.title, public.media_episodes.title),
    still_path = COALESCE(EXCLUDED.still_path, public.media_episodes.still_path),
    overview = COALESCE(EXCLUDED.overview, public.media_episodes.overview),
    vote_average = COALESCE(EXCLUDED.vote_average, public.media_episodes.vote_average),
    air_date = COALESCE(EXCLUDED.air_date, public.media_episodes.air_date),
    runtime = COALESCE(EXCLUDED.runtime, public.media_episodes.runtime),
    updated_at = pg_catalog.now()
  RETURNING id INTO v_media_episode_id;

  INSERT INTO public.watched_episode_progress (
    watchlist_id, media_episode_id, created_at, updated_at
  )
  VALUES (
    p_watchlist_id, v_media_episode_id, pg_catalog.now(), pg_catalog.now()
  )
  ON CONFLICT (watchlist_id, media_episode_id) DO UPDATE
    SET updated_at = pg_catalog.now()
  RETURNING id INTO v_progress_id;

  RETURN v_progress_id;
END;
$function$;

CREATE FUNCTION public.upsert_watched_episodes(
  p_watchlist_id uuid,
  p_episodes jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_episode jsonb;
  v_count integer := 0;
BEGIN
  IF pg_catalog.jsonb_typeof(p_episodes) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Episodes payload must be a JSON array'
      USING ERRCODE = '22023';
  END IF;

  FOR v_episode IN SELECT value FROM pg_catalog.jsonb_array_elements(p_episodes)
  LOOP
    PERFORM public._upsert_watched_episode(p_watchlist_id, v_episode);
    v_count := v_count + 1;
  END LOOP;

  RETURN v_count;
END;
$function$;

CREATE FUNCTION public.watchlist_episodes_api_write()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_is_service boolean := COALESCE(auth.role() = 'service_role', false);
  v_progress_id uuid;
BEGIN
  IF TG_OP = 'INSERT' THEN
    v_progress_id := public._upsert_watched_episode(
      NEW.watchlist_id,
      pg_catalog.to_jsonb(NEW)
    );
    SELECT e.* INTO NEW
    FROM public.watchlist_episodes AS e
    WHERE e.id = v_progress_id;
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    IF NEW.id IS DISTINCT FROM OLD.id
       OR NEW.watchlist_id IS DISTINCT FROM OLD.watchlist_id
       OR NEW.media_episode_id IS DISTINCT FROM OLD.media_episode_id
       OR NEW.season_number IS DISTINCT FROM OLD.season_number
       OR NEW.episode_number IS DISTINCT FROM OLD.episode_number THEN
      RAISE EXCEPTION 'Watched episode identity cannot be changed through the view'
        USING ERRCODE = '23514';
    END IF;
    v_progress_id := public._upsert_watched_episode(
      NEW.watchlist_id,
      pg_catalog.to_jsonb(NEW)
    );
    SELECT e.* INTO NEW
    FROM public.watchlist_episodes AS e
    WHERE e.id = v_progress_id;
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    IF NOT v_is_service AND NOT EXISTS (
      SELECT 1
      FROM public.watchlist_entries AS w
      WHERE w.id = OLD.watchlist_id
        AND w.user_id = v_user_id
    ) THEN
      RAISE EXCEPTION 'Cannot delete another user''s watched episode'
        USING ERRCODE = '42501';
    END IF;
    DELETE FROM public.watched_episode_progress WHERE id = OLD.id;
    RETURN OLD;
  END IF;

  RETURN NULL;
END;
$function$;

CREATE TRIGGER watchlist_episodes_api_write_trigger
INSTEAD OF INSERT OR UPDATE OR DELETE ON public.watchlist_episodes
FOR EACH ROW EXECUTE FUNCTION public.watchlist_episodes_api_write();

GRANT EXECUTE ON FUNCTION public.upsert_watched_episodes(uuid, jsonb)
  TO authenticated, service_role;
REVOKE ALL ON FUNCTION public._upsert_watched_episode(uuid, jsonb)
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.watchlist_api_write()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.list_items_api_write()
  FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.watchlist_episodes_api_write()
  FROM PUBLIC, anon, authenticated;

ANALYZE public.media_catalog;
ANALYZE public.media_episodes;
ANALYZE public.watchlist_entries;
ANALYZE public.list_item_entries;
ANALYZE public.watched_episode_progress;

COMMIT;
