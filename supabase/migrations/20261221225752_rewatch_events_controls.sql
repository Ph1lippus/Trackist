BEGIN;

ALTER TABLE public.rewatch_events
  ADD COLUMN event_type text;

UPDATE public.rewatch_events AS re
SET event_type = CASE
  WHEN re.media_episode_id IS NOT NULL THEN 'episode'
  WHEN mc.media_type = 'movie' THEN 'movie'
  ELSE 'tv_show'
END
FROM public.media_catalog AS mc
WHERE mc.id = re.media_catalog_id;

ALTER TABLE public.rewatch_events
  ALTER COLUMN event_type SET NOT NULL,
  ADD CONSTRAINT rewatch_events_event_type_check
    CHECK (event_type IN ('movie', 'episode', 'tv_show')),
  ADD CONSTRAINT rewatch_events_episode_type_check
    CHECK (
      (event_type = 'episode' AND media_episode_id IS NOT NULL)
      OR (event_type IN ('movie', 'tv_show') AND media_episode_id IS NULL)
    );

CREATE INDEX rewatch_events_user_media_type_idx
  ON public.rewatch_events (user_id, media_catalog_id, event_type);

CREATE OR REPLACE FUNCTION public.log_rewatch(
  p_watchlist_id uuid,
  p_season_number integer DEFAULT NULL,
  p_episode_number integer DEFAULT NULL
)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_media_catalog_id uuid;
  v_media_episode_id uuid;
  v_media_type text;
  v_completed_at timestamp with time zone;
  v_event_id uuid;
  v_event_type text;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required to log a rewatch'
      USING ERRCODE = '42501';
  END IF;

  SELECT w.media_catalog_id, w.completed_at, m.media_type
  INTO v_media_catalog_id, v_completed_at, v_media_type
  FROM public.watchlist_entries AS w
  JOIN public.media_catalog AS m ON m.id = w.media_catalog_id
  WHERE w.id = p_watchlist_id
    AND w.user_id = v_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Watchlist item was not found for the current user'
      USING ERRCODE = '42501';
  END IF;

  IF v_media_type = 'movie' THEN
    IF p_season_number IS NOT NULL
      OR p_episode_number IS NOT NULL
      OR v_completed_at IS NULL THEN
      RAISE EXCEPTION 'Only previously completed movies can be logged as rewatches'
        USING ERRCODE = '22023';
    END IF;
    v_event_type := 'movie';
  ELSIF v_media_type = 'tv' THEN
    IF p_season_number IS NULL OR p_episode_number IS NULL THEN
      RAISE EXCEPTION 'A TV rewatch must identify a previously watched episode'
        USING ERRCODE = '22023';
    END IF;

    SELECT e.id INTO v_media_episode_id
    FROM public.media_episodes AS e
    WHERE e.media_catalog_id = v_media_catalog_id
      AND e.season_number = p_season_number
      AND e.episode_number = p_episode_number;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'Episode was not found for this TV show'
        USING ERRCODE = '22023';
    END IF;

    IF NOT (
      EXISTS (
        SELECT 1
        FROM public.watched_episode_progress AS p
        WHERE p.watchlist_id = p_watchlist_id
          AND p.media_episode_id = v_media_episode_id
      )
      OR EXISTS (
        SELECT 1
        FROM public.rewatch_events AS re
        WHERE re.user_id = v_user_id
          AND re.media_catalog_id = v_media_catalog_id
          AND re.media_episode_id = v_media_episode_id
          AND re.event_type = 'episode'
      )
    ) THEN
      RAISE EXCEPTION 'Only previously watched episodes can be logged as rewatches'
        USING ERRCODE = '22023';
    END IF;
    v_event_type := 'episode';
  ELSE
    RAISE EXCEPTION 'Unsupported media type for rewatch'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.rewatch_events (
    user_id,
    media_catalog_id,
    media_episode_id,
    event_type
  )
  VALUES (
    v_user_id,
    v_media_catalog_id,
    v_media_episode_id,
    v_event_type
  )
  RETURNING id INTO v_event_id;

  RETURN v_event_id;
END;
$function$;

CREATE FUNCTION public.log_tv_rewatch_completion(p_watchlist_id uuid)
RETURNS uuid
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
  v_media_catalog_id uuid;
  v_media_type text;
  v_status text;
  v_event_id uuid;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required to log a TV rewatch'
      USING ERRCODE = '42501';
  END IF;

  SELECT w.media_catalog_id, m.media_type, w.status
  INTO v_media_catalog_id, v_media_type, v_status
  FROM public.watchlist_entries AS w
  JOIN public.media_catalog AS m ON m.id = w.media_catalog_id
  WHERE w.id = p_watchlist_id
    AND w.user_id = v_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Watchlist item was not found for the current user'
      USING ERRCODE = '42501';
  END IF;

  IF v_media_type <> 'tv' OR v_status NOT IN ('completed', 'caught_up') THEN
    RAISE EXCEPTION 'Only finished TV shows can be logged as completed rewatches'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.rewatch_events (user_id, media_catalog_id, event_type)
  VALUES (v_user_id, v_media_catalog_id, 'tv_show')
  RETURNING id INTO v_event_id;

  RETURN v_event_id;
END;
$function$;

CREATE FUNCTION public.delete_rewatch_event(p_event_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog
AS $function$
DECLARE
  v_user_id uuid := auth.uid();
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication is required to remove a rewatch event'
      USING ERRCODE = '42501';
  END IF;

  DELETE FROM public.rewatch_events
  WHERE id = p_event_id
    AND user_id = v_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Rewatch event was not found for the current user'
      USING ERRCODE = '42501';
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.log_rewatch(uuid, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.log_rewatch(uuid, integer, integer)
  TO authenticated;

REVOKE ALL ON FUNCTION public.log_tv_rewatch_completion(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.log_tv_rewatch_completion(uuid)
  TO authenticated;

REVOKE ALL ON FUNCTION public.delete_rewatch_event(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_rewatch_event(uuid)
  TO authenticated;

COMMIT;