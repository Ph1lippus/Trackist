BEGIN;

CREATE TABLE public.rewatch_events (
  id uuid PRIMARY KEY DEFAULT pg_catalog.gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  media_catalog_id uuid NOT NULL
    REFERENCES public.media_catalog(id) ON DELETE RESTRICT,
  media_episode_id uuid
    REFERENCES public.media_episodes(id) ON DELETE RESTRICT,
  watched_at timestamp with time zone NOT NULL DEFAULT pg_catalog.now()
);

CREATE INDEX rewatch_events_user_watched_at_idx
  ON public.rewatch_events (user_id, watched_at DESC);
CREATE INDEX rewatch_events_user_media_idx
  ON public.rewatch_events (user_id, media_catalog_id, media_episode_id);

ALTER TABLE public.rewatch_events ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own rewatch events"
  ON public.rewatch_events
  FOR SELECT TO authenticated
  USING (user_id = (SELECT auth.uid()));

REVOKE ALL ON TABLE public.rewatch_events FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.rewatch_events TO authenticated;
GRANT ALL PRIVILEGES ON public.rewatch_events TO service_role;

CREATE FUNCTION public.log_rewatch(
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
        )
    ) THEN
      RAISE EXCEPTION 'Only previously watched episodes can be logged as rewatches'
        USING ERRCODE = '22023';
    END IF;
  ELSE
    RAISE EXCEPTION 'Unsupported media type for rewatch'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.rewatch_events (
    user_id,
    media_catalog_id,
    media_episode_id
  )
  VALUES (
    v_user_id,
    v_media_catalog_id,
    v_media_episode_id
  )
  RETURNING id INTO v_event_id;

  RETURN v_event_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.log_rewatch(uuid, integer, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.log_rewatch(uuid, integer, integer)
  TO authenticated;

COMMIT;
