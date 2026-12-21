BEGIN;

CREATE OR REPLACE FUNCTION public.log_tv_rewatch_completion(p_watchlist_id uuid)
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

  IF NOT EXISTS (
    SELECT 1
    FROM public.rewatch_events AS re
    WHERE re.user_id = v_user_id
      AND re.media_catalog_id = v_media_catalog_id
      AND re.event_type = 'episode'
  ) THEN
    RAISE EXCEPTION 'Log at least one episode replay before finishing a TV rewatch'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.rewatch_events (user_id, media_catalog_id, event_type)
  VALUES (v_user_id, v_media_catalog_id, 'tv_show')
  RETURNING id INTO v_event_id;

  RETURN v_event_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.log_tv_rewatch_completion(uuid)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.log_tv_rewatch_completion(uuid)
  TO authenticated;

COMMIT;