--
-- PostgreSQL database dump
--

-- Dumped from database version 17.6
-- Dumped by pg_dump version 19.0

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA IF NOT EXISTS public;


--
-- Name: SCHEMA public; Type: COMMENT; Schema: -; Owner: -
--

COMMENT ON SCHEMA public IS 'standard public schema';


--
-- Name: _upsert_watched_episode(uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public._upsert_watched_episode(p_watchlist_id uuid, p_episode jsonb) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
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
$$;


--
-- Name: assign_list_item_position(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.assign_list_item_position() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
  IF NEW.position IS NULL OR NEW.position = 0 THEN
    -- Get the highest position for this list and add 1
    SELECT COALESCE(MAX(position), 0) + 1 INTO NEW.position
    FROM public.list_items
    WHERE list_id = NEW.list_id;
  END IF;
  RETURN NEW;
END;
$$;


--
-- Name: block_ip(text, text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.block_ip(ip text, reason text, duration_hours integer DEFAULT 24) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
declare hashed_ip text; begin
  hashed_ip := encode(digest(ip, 'sha256'), 'hex');
  insert into public.blocked_ips (ip_hash, reason, expires_at) values (hashed_ip, reason, now() + (duration_hours || ' hours')::interval)
  on conflict (ip_hash) do update set reason = excluded.reason, attempt_count = blocked_ips.attempt_count + 1, expires_at = excluded.expires_at;
end; $$;


--
-- Name: check_list_completion(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.check_list_completion() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog'
    AS $$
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
$$;


--
-- Name: delete_rewatch_event(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.delete_rewatch_event(p_event_id uuid) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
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
$$;


--
-- Name: get_email_by_username(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_email_by_username(username_input text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
DECLARE
    user_email TEXT;
BEGIN
    SELECT email INTO user_email
    FROM auth.users
    WHERE raw_user_meta_data->>'username' = username_input
    LIMIT 1;
    RETURN user_email;
END;
$$;


--
-- Name: get_my_watch_statistics(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.get_my_watch_statistics() RETURNS TABLE(total_episodes_watched bigint, total_watch_time_minutes bigint)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
    RETURN QUERY
    SELECT 
        COUNT(*)::bigint as total_episodes_watched,
        COALESCE(SUM(COALESCE(we.runtime, 0)), 0)::bigint as total_watch_time_minutes
    FROM public.watchlist_episodes we
    INNER JOIN public.watchlist w ON w.id = we.watchlist_id
    WHERE w.user_id = auth.uid();
END;
$$;


--
-- Name: handle_new_user(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
BEGIN
    INSERT INTO public.profiles (id, display_name, created_at, updated_at)
    VALUES (
        NEW.id,
        COALESCE(
            NEW.raw_user_meta_data->>'username',
            NEW.raw_user_meta_data->>'full_name',
            NEW.raw_user_meta_data->>'name',
            split_part(NEW.email, '@', 1)
        ),
        NEW.created_at,
        NEW.created_at
    );
    RETURN NEW;
EXCEPTION
    WHEN OTHERS THEN
        -- Log the error but allow sign-up to succeed
        RAISE WARNING 'Failed to create profile for user %: %', NEW.id, SQLERRM;
        RETURN NEW;
END;
$$;


--
-- Name: hash_ip(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hash_ip(ip text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
begin return encode(digest(ip, 'sha256'), 'hex'); end; $$;


--
-- Name: is_admin(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_admin() RETURNS boolean
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.profiles
    WHERE id = auth.uid() AND role = 'admin'
  )
$$;


--
-- Name: is_ip_blocked(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.is_ip_blocked(ip text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
declare hashed_ip text; blocked boolean; begin
  hashed_ip := encode(digest(ip, 'sha256'), 'hex');
  select exists(select 1 from public.blocked_ips where ip_hash = hashed_ip and (expires_at is null or expires_at > now())) into blocked;
  return blocked;
end; $$;


--
-- Name: list_items_api_write(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.list_items_api_write() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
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
$$;


--
-- Name: log_rewatch(uuid, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.log_rewatch(p_watchlist_id uuid, p_season_number integer DEFAULT NULL::integer, p_episode_number integer DEFAULT NULL::integer) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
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
$$;


--
-- Name: log_tv_rewatch_completion(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.log_tv_rewatch_completion(p_watchlist_id uuid) RETURNS uuid
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
DECLARE
  v_user_id uuid := auth.uid();
  v_media_catalog_id uuid;
  v_media_type text;
  v_status text;
  v_event_id uuid;
  v_watched_at timestamp with time zone := pg_catalog.now();
  v_episode_count integer;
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

  INSERT INTO public.rewatch_events (
    user_id,
    media_catalog_id,
    media_episode_id,
    event_type,
    watched_at
  )
  SELECT
    v_user_id,
    v_media_catalog_id,
    watched.media_episode_id,
    'episode',
    v_watched_at
  FROM (
    SELECT progress.media_episode_id
    FROM public.watched_episode_progress AS progress
    WHERE progress.watchlist_id = p_watchlist_id

    UNION

    SELECT re.media_episode_id
    FROM public.rewatch_events AS re
    WHERE re.user_id = v_user_id
      AND re.media_catalog_id = v_media_catalog_id
      AND re.event_type = 'episode'
      AND re.media_episode_id IS NOT NULL
  ) AS watched;

  GET DIAGNOSTICS v_episode_count = ROW_COUNT;
  IF v_episode_count = 0 THEN
    RAISE EXCEPTION 'No previously watched episodes are available to log as a rewatch'
      USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.rewatch_events (
    user_id,
    media_catalog_id,
    event_type,
    watched_at
  )
  VALUES (
    v_user_id,
    v_media_catalog_id,
    'tv_show',
    v_watched_at
  )
  RETURNING id INTO v_event_id;

  RETURN v_event_id;
END;
$$;


--
-- Name: prevent_duplicate_episodes(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.prevent_duplicate_episodes() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
BEGIN
    -- Delete any existing episode with the same watchlist_id, season, and episode
    DELETE FROM public.watchlist_episodes
    WHERE watchlist_id = NEW.watchlist_id
      AND season_number = NEW.season_number
      AND episode_number = NEW.episode_number
      AND id != NEW.id;

    RETURN NEW;
END;
$$;


--
-- Name: set_tv_show_defaults(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.set_tv_show_defaults() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
BEGIN
    -- Only apply to TV and anime (anime is treated as tv on TMDB)
    IF NEW.media_type IN ('tv') THEN
        -- Ensure total_episodes is never NULL or negative
        IF NEW.total_episodes IS NULL OR NEW.total_episodes < 0 THEN
            NEW.total_episodes := 0;
        END IF;

        -- Ensure total_seasons is never NULL or less than 1
        IF NEW.total_seasons IS NULL OR NEW.total_seasons < 1 THEN
            NEW.total_seasons := 1;
        END IF;

        -- Ensure current_episode is never NULL or negative
        IF NEW.current_episode IS NULL OR NEW.current_episode < 0 THEN
            NEW.current_episode := 0;
        END IF;

        -- Ensure current_season is never NULL or less than 1
        IF NEW.current_season IS NULL OR NEW.current_season < 1 THEN
            NEW.current_season := 1;
        END IF;

        -- If status is 'watching' but no progress, default to season 1, episode 1
        IF NEW.status = 'watching' AND NEW.current_episode = 0 THEN
            NEW.current_episode := 1;
        END IF;

        -- If total_episodes > 0 and current_episode >= total_episodes, auto-complete
        IF NEW.total_episodes > 0 AND NEW.current_episode >= NEW.total_episodes THEN
            NEW.status := 'completed';
            NEW.completed_at := COALESCE(NEW.completed_at, NOW());
        END IF;
    END IF;

    RETURN NEW;
END;
$$;


--
-- Name: unblock_ip(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.unblock_ip(ip text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    AS $$
declare hashed_ip text; begin
  hashed_ip := encode(digest(ip, 'sha256'), 'hex');
  delete from public.blocked_ips where ip_hash = hashed_ip;
end; $$;


--
-- Name: update_list_item_watched(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_list_item_watched() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    IF NEW.list_item_id IS NOT NULL THEN
        UPDATE list_items
        SET watched_at = NEW.watched_date
        WHERE id = NEW.list_item_id
        AND watched_at IS NULL;
    END IF;
    RETURN NEW;
END;
$$;


--
-- Name: update_mfa_backup_codes_timestamp(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_mfa_backup_codes_timestamp() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin new.updated_at = now(); return new; end; $$;


--
-- Name: update_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$;


--
-- Name: upsert_watched_episodes(uuid, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.upsert_watched_episodes(p_watchlist_id uuid, p_episodes jsonb) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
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
$$;


--
-- Name: watchlist_api_write(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.watchlist_api_write() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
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
$$;


--
-- Name: watchlist_episodes_api_write(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.watchlist_episodes_api_write() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'pg_catalog'
    AS $$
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
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: auth_audit_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.auth_audit_log (
    id bigint NOT NULL,
    user_id uuid,
    event_type text NOT NULL,
    ip_hash text,
    user_agent text,
    metadata jsonb DEFAULT '{}'::jsonb,
    risk_score integer DEFAULT 0,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: auth_audit_log_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.auth_audit_log_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: auth_audit_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.auth_audit_log_id_seq OWNED BY public.auth_audit_log.id;


--
-- Name: blocked_ips; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.blocked_ips (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    ip_hash text NOT NULL,
    reason text NOT NULL,
    attempt_count integer DEFAULT 0,
    blocked_at timestamp with time zone DEFAULT now(),
    expires_at timestamp with time zone,
    created_by uuid
);


--
-- Name: list_follows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.list_follows (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    list_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: list_item_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.list_item_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    list_id uuid NOT NULL,
    added_at timestamp with time zone DEFAULT now(),
    watched_at timestamp with time zone,
    "position" integer DEFAULT 0,
    media_catalog_id uuid NOT NULL
);


--
-- Name: media_catalog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.media_catalog (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    media_type text NOT NULL,
    tmdb_id integer,
    title text NOT NULL,
    poster_path text,
    overview text,
    vote_average real,
    release_date text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT media_catalog_media_type_check CHECK ((media_type = ANY (ARRAY['movie'::text, 'tv'::text])))
);


--
-- Name: list_items; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.list_items WITH (security_invoker='true') AS
 SELECT li.id,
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
    li."position"
   FROM (public.list_item_entries li
     JOIN public.media_catalog m ON ((m.id = li.media_catalog_id)));


--
-- Name: list_stats; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.list_stats AS
SELECT
    NULL::uuid AS id,
    NULL::text AS title,
    NULL::text AS description,
    NULL::boolean AS is_public,
    NULL::uuid AS user_id,
    NULL::timestamp with time zone AS completed_at,
    NULL::bigint AS item_count,
    NULL::bigint AS watched_count,
    NULL::bigint AS follower_count,
    NULL::boolean AS is_completed;


--
-- Name: lists; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.lists (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    title text NOT NULL,
    description text,
    is_public boolean DEFAULT false,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: media_episodes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.media_episodes (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    media_catalog_id uuid NOT NULL,
    season_number integer NOT NULL,
    episode_number integer NOT NULL,
    tmdb_episode_id integer,
    title text,
    still_path text,
    overview text,
    vote_average real,
    air_date date,
    runtime integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: media_metadata_archive; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.media_metadata_archive (
    source_relation text NOT NULL,
    source_row_id uuid NOT NULL,
    media_catalog_id uuid,
    media_episode_id uuid,
    metadata jsonb NOT NULL,
    archived_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT media_metadata_archive_source_relation_check CHECK ((source_relation = ANY (ARRAY['watchlist'::text, 'list_items'::text, 'watchlist_episodes'::text])))
);


--
-- Name: notification_check_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.notification_check_runs (
    user_id uuid NOT NULL,
    last_completed_at timestamp with time zone NOT NULL
);


--
-- Name: profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    display_name text,
    bio text,
    avatar_url text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    role text DEFAULT 'user'::text NOT NULL,
    show_stremio_button boolean DEFAULT false NOT NULL,
    show_letterbox_button boolean DEFAULT false NOT NULL,
    show_media_card_icons boolean DEFAULT false NOT NULL,
    notify_new_episode boolean DEFAULT true NOT NULL,
    notify_new_season boolean DEFAULT true NOT NULL,
    notify_release_date boolean DEFAULT true NOT NULL,
    timezone text DEFAULT 'UTC'::text,
    notify_hour time without time zone DEFAULT '08:00:00'::time without time zone,
    country_code character(2) DEFAULT 'PT'::bpchar,
    movie_notify_on_digital boolean DEFAULT true,
    always_open_detail_sidebar boolean DEFAULT false NOT NULL,
    show_tmdb_button boolean DEFAULT false NOT NULL,
    approved boolean DEFAULT false NOT NULL
);


--
-- Name: push_subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.push_subscriptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    endpoint text,
    keys jsonb DEFAULT '{}'::jsonb NOT NULL,
    user_agent text,
    created_at timestamp with time zone DEFAULT now(),
    last_seen timestamp with time zone DEFAULT now(),
    platform text DEFAULT 'web'::text NOT NULL,
    token text,
    CONSTRAINT push_subscriptions_keys_valid CHECK ((jsonb_typeof(keys) = 'object'::text))
);


--
-- Name: rewatch_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.rewatch_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    media_catalog_id uuid NOT NULL,
    media_episode_id uuid,
    watched_at timestamp with time zone DEFAULT now() NOT NULL,
    event_type text NOT NULL,
    CONSTRAINT rewatch_events_episode_type_check CHECK ((((event_type = 'episode'::text) AND (media_episode_id IS NOT NULL)) OR ((event_type = ANY (ARRAY['movie'::text, 'tv_show'::text])) AND (media_episode_id IS NULL)))),
    CONSTRAINT rewatch_events_event_type_check CHECK ((event_type = ANY (ARRAY['movie'::text, 'episode'::text, 'tv_show'::text])))
);


--
-- Name: user_follows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_follows (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    follower_id uuid NOT NULL,
    followed_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    CONSTRAINT no_self_follow CHECK ((follower_id <> followed_id))
);


--
-- Name: user_follower_counts; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.user_follower_counts WITH (security_invoker='true') AS
 SELECT followed_id AS user_id,
    count(*) AS follower_count
   FROM public.user_follows
  GROUP BY followed_id;


--
-- Name: user_mfa_backup_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_mfa_backup_codes (
    user_id uuid NOT NULL,
    codes jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: user_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_sessions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    session_id text NOT NULL,
    device_info jsonb,
    ip_hash text,
    location text,
    created_at timestamp with time zone DEFAULT now(),
    last_active timestamp with time zone DEFAULT now(),
    revoked_at timestamp with time zone
);


--
-- Name: watched_episode_progress; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.watched_episode_progress (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    watchlist_id uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    media_episode_id uuid NOT NULL
);


--
-- Name: watchlist_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.watchlist_entries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    release_date text,
    total_seasons integer DEFAULT 1,
    total_episodes integer DEFAULT 0,
    current_season integer DEFAULT 1,
    current_episode integer DEFAULT 0,
    status text DEFAULT 'planning'::text,
    started_watching_at timestamp with time zone,
    completed_at timestamp with time zone,
    last_watched_at timestamp with time zone,
    added_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    last_season_number integer DEFAULT 1,
    last_season_check timestamp with time zone,
    watched_episodes_count integer DEFAULT 0,
    next_season_number integer DEFAULT 1,
    next_episode_number integer DEFAULT 1,
    next_air_at text,
    last_notified_ref text,
    digital_release_date date,
    last_movie_notified_ref text,
    watch_providers jsonb DEFAULT '{}'::jsonb,
    last_provider_sync timestamp with time zone,
    media_catalog_id uuid NOT NULL,
    CONSTRAINT watchlist_status_check CHECK ((status = ANY (ARRAY['planning'::text, 'watching'::text, 'paused'::text, 'completed'::text, 'dropped'::text, 'caught_up'::text])))
);


--
-- Name: COLUMN watchlist_entries.last_season_number; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.watchlist_entries.last_season_number IS 'The latest season number available for this TV show, updated when new seasons are detected';


--
-- Name: COLUMN watchlist_entries.watched_episodes_count; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.watchlist_entries.watched_episodes_count IS 'Cached count of watched episodes from watchlist_episodes table';


--
-- Name: COLUMN watchlist_entries.next_season_number; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.watchlist_entries.next_season_number IS 'Cached next episode season number';


--
-- Name: COLUMN watchlist_entries.next_episode_number; Type: COMMENT; Schema: public; Owner: -
--

COMMENT ON COLUMN public.watchlist_entries.next_episode_number IS 'Cached next episode episode number';


--
-- Name: watchlist; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.watchlist WITH (security_invoker='true') AS
 SELECT w.id,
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
   FROM (public.watchlist_entries w
     JOIN public.media_catalog m ON ((m.id = w.media_catalog_id)));


--
-- Name: watchlist_episodes; Type: VIEW; Schema: public; Owner: -
--

CREATE VIEW public.watchlist_episodes WITH (security_invoker='true') AS
 SELECT p.id,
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
   FROM (public.watched_episode_progress p
     JOIN public.media_episodes e ON ((e.id = p.media_episode_id)));


--
-- Name: auth_audit_log id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_audit_log ALTER COLUMN id SET DEFAULT nextval('public.auth_audit_log_id_seq'::regclass);


--
-- Name: auth_audit_log auth_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_audit_log
    ADD CONSTRAINT auth_audit_log_pkey PRIMARY KEY (id);


--
-- Name: blocked_ips blocked_ips_ip_hash_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blocked_ips
    ADD CONSTRAINT blocked_ips_ip_hash_key UNIQUE (ip_hash);


--
-- Name: blocked_ips blocked_ips_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blocked_ips
    ADD CONSTRAINT blocked_ips_pkey PRIMARY KEY (id);


--
-- Name: list_follows list_follows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.list_follows
    ADD CONSTRAINT list_follows_pkey PRIMARY KEY (id);


--
-- Name: list_item_entries list_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.list_item_entries
    ADD CONSTRAINT list_items_pkey PRIMARY KEY (id);

ALTER TABLE public.list_item_entries CLUSTER ON list_items_pkey;


--
-- Name: list_item_entries list_items_unique_list_media_catalog; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.list_item_entries
    ADD CONSTRAINT list_items_unique_list_media_catalog UNIQUE (list_id, media_catalog_id);


--
-- Name: lists lists_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lists
    ADD CONSTRAINT lists_pkey PRIMARY KEY (id);


--
-- Name: media_catalog media_catalog_identity_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_catalog
    ADD CONSTRAINT media_catalog_identity_key UNIQUE (media_type, tmdb_id);


--
-- Name: media_catalog media_catalog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_catalog
    ADD CONSTRAINT media_catalog_pkey PRIMARY KEY (id);


--
-- Name: media_episodes media_episodes_identity_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_episodes
    ADD CONSTRAINT media_episodes_identity_key UNIQUE (media_catalog_id, season_number, episode_number);


--
-- Name: media_episodes media_episodes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_episodes
    ADD CONSTRAINT media_episodes_pkey PRIMARY KEY (id);


--
-- Name: media_metadata_archive media_metadata_archive_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_metadata_archive
    ADD CONSTRAINT media_metadata_archive_pkey PRIMARY KEY (source_relation, source_row_id);


--
-- Name: notification_check_runs notification_check_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_check_runs
    ADD CONSTRAINT notification_check_runs_pkey PRIMARY KEY (user_id);


--
-- Name: profiles profiles_display_name_key1; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_display_name_key1 UNIQUE (display_name);


--
-- Name: profiles profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);


--
-- Name: push_subscriptions push_subscriptions_endpoint_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_endpoint_key UNIQUE (endpoint);


--
-- Name: push_subscriptions push_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_pkey PRIMARY KEY (id);


--
-- Name: rewatch_events rewatch_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewatch_events
    ADD CONSTRAINT rewatch_events_pkey PRIMARY KEY (id);


--
-- Name: user_follows unique_follow; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_follows
    ADD CONSTRAINT unique_follow UNIQUE (follower_id, followed_id);


--
-- Name: list_follows unique_user_list_follow; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.list_follows
    ADD CONSTRAINT unique_user_list_follow UNIQUE (user_id, list_id);


--
-- Name: user_follows user_follows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_follows
    ADD CONSTRAINT user_follows_pkey PRIMARY KEY (id);


--
-- Name: user_mfa_backup_codes user_mfa_backup_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_mfa_backup_codes
    ADD CONSTRAINT user_mfa_backup_codes_pkey PRIMARY KEY (user_id);


--
-- Name: user_sessions user_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_sessions
    ADD CONSTRAINT user_sessions_pkey PRIMARY KEY (id);


--
-- Name: watched_episode_progress watched_episode_progress_unique_episode; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.watched_episode_progress
    ADD CONSTRAINT watched_episode_progress_unique_episode UNIQUE (watchlist_id, media_episode_id);


--
-- Name: watched_episode_progress watchlist_episodes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.watched_episode_progress
    ADD CONSTRAINT watchlist_episodes_pkey PRIMARY KEY (id);

ALTER TABLE public.watched_episode_progress CLUSTER ON watchlist_episodes_pkey;


--
-- Name: watchlist_entries watchlist_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.watchlist_entries
    ADD CONSTRAINT watchlist_pkey PRIMARY KEY (id);

ALTER TABLE public.watchlist_entries CLUSTER ON watchlist_pkey;


--
-- Name: watchlist_entries watchlist_unique_user_media_catalog; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.watchlist_entries
    ADD CONSTRAINT watchlist_unique_user_media_catalog UNIQUE (user_id, media_catalog_id);


--
-- Name: idx_auth_audit_log_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_auth_audit_log_created_at ON public.auth_audit_log USING btree (created_at DESC);


--
-- Name: idx_auth_audit_log_event_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_auth_audit_log_event_type ON public.auth_audit_log USING btree (event_type);


--
-- Name: idx_auth_audit_log_risk_score; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_auth_audit_log_risk_score ON public.auth_audit_log USING btree (risk_score DESC);


--
-- Name: idx_auth_audit_log_user_id_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_auth_audit_log_user_id_created_at ON public.auth_audit_log USING btree (user_id, created_at DESC);


--
-- Name: idx_blocked_ips_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_blocked_ips_expires_at ON public.blocked_ips USING btree (expires_at);


--
-- Name: idx_blocked_ips_ip_hash; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_blocked_ips_ip_hash ON public.blocked_ips USING btree (ip_hash);


--
-- Name: idx_list_follows_list_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_list_follows_list_id ON public.list_follows USING btree (list_id);


--
-- Name: idx_list_follows_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_list_follows_user_id ON public.list_follows USING btree (user_id);


--
-- Name: idx_list_item_entries_media_catalog_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_list_item_entries_media_catalog_id ON public.list_item_entries USING btree (media_catalog_id);


--
-- Name: idx_list_items_list_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_list_items_list_id ON public.list_item_entries USING btree (list_id);


--
-- Name: idx_list_items_position; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_list_items_position ON public.list_item_entries USING btree (list_id, "position");


--
-- Name: idx_list_items_watched_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_list_items_watched_at ON public.list_item_entries USING btree (watched_at);


--
-- Name: idx_lists_is_public; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_lists_is_public ON public.lists USING btree (is_public);


--
-- Name: idx_lists_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_lists_user_id ON public.lists USING btree (user_id);


--
-- Name: idx_notification_check_runs_completed; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_notification_check_runs_completed ON public.notification_check_runs USING btree (last_completed_at);


--
-- Name: idx_profiles_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_profiles_user_id ON public.profiles USING btree (id);


--
-- Name: idx_push_subscriptions_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_push_subscriptions_user ON public.push_subscriptions USING btree (user_id);


--
-- Name: idx_push_subscriptions_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_push_subscriptions_user_id ON public.push_subscriptions USING btree (user_id);


--
-- Name: idx_user_follows_followed; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_follows_followed ON public.user_follows USING btree (followed_id);


--
-- Name: idx_user_follows_follower; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_follows_follower ON public.user_follows USING btree (follower_id);


--
-- Name: idx_user_sessions_session_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_sessions_session_id ON public.user_sessions USING btree (session_id);


--
-- Name: idx_user_sessions_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_user_sessions_user_id ON public.user_sessions USING btree (user_id);


--
-- Name: idx_watched_episode_progress_media_episode_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_watched_episode_progress_media_episode_id ON public.watched_episode_progress USING btree (media_episode_id);


--
-- Name: idx_watchlist_entries_media_catalog_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_watchlist_entries_media_catalog_id ON public.watchlist_entries USING btree (media_catalog_id);


--
-- Name: idx_watchlist_entries_user_digital_release; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_watchlist_entries_user_digital_release ON public.watchlist_entries USING btree (user_id, digital_release_date) WHERE (digital_release_date IS NOT NULL);


--
-- Name: idx_watchlist_entries_user_next_air_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_watchlist_entries_user_next_air_at ON public.watchlist_entries USING btree (user_id, next_air_at) WHERE (next_air_at IS NOT NULL);


--
-- Name: idx_watchlist_episodes_watchlist; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_watchlist_episodes_watchlist ON public.watched_episode_progress USING btree (watchlist_id);


--
-- Name: idx_watchlist_last_provider_sync; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_watchlist_last_provider_sync ON public.watchlist_entries USING btree (last_provider_sync);


--
-- Name: idx_watchlist_last_season_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_watchlist_last_season_number ON public.watchlist_entries USING btree (last_season_number);


--
-- Name: idx_watchlist_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_watchlist_user_id ON public.watchlist_entries USING btree (user_id);


--
-- Name: idx_watchlist_user_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_watchlist_user_status ON public.watchlist_entries USING btree (user_id, status);


--
-- Name: profiles_approved_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX profiles_approved_idx ON public.profiles USING btree (approved);


--
-- Name: profiles_display_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX profiles_display_name_key ON public.profiles USING btree (display_name);


--
-- Name: push_subscriptions_token_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX push_subscriptions_token_key ON public.push_subscriptions USING btree (token);


--
-- Name: rewatch_events_user_media_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rewatch_events_user_media_idx ON public.rewatch_events USING btree (user_id, media_catalog_id, media_episode_id);


--
-- Name: rewatch_events_user_media_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rewatch_events_user_media_type_idx ON public.rewatch_events USING btree (user_id, media_catalog_id, event_type);


--
-- Name: rewatch_events_user_watched_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX rewatch_events_user_watched_at_idx ON public.rewatch_events USING btree (user_id, watched_at DESC);


--
-- Name: uq_user_sessions_user_id_session_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uq_user_sessions_user_id_session_id ON public.user_sessions USING btree (user_id, session_id);


--
-- Name: list_stats _RETURN; Type: RULE; Schema: public; Owner: -
--

CREATE OR REPLACE VIEW public.list_stats WITH (security_invoker='true') AS
 SELECT l.id,
    l.title,
    l.description,
    l.is_public,
    l.user_id,
    l.completed_at,
    count(DISTINCT li.id) AS item_count,
    count(DISTINCT li.watched_at) AS watched_count,
    count(DISTINCT lf.user_id) AS follower_count,
        CASE
            WHEN ((count(DISTINCT li.id) > 0) AND (count(DISTINCT li.watched_at) = count(DISTINCT li.id))) THEN true
            ELSE false
        END AS is_completed
   FROM ((public.lists l
     LEFT JOIN public.list_item_entries li ON ((l.id = li.list_id)))
     LEFT JOIN public.list_follows lf ON ((l.id = lf.list_id)))
  GROUP BY l.id;


--
-- Name: list_item_entries after_list_item_update; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER after_list_item_update AFTER UPDATE OF watched_at ON public.list_item_entries FOR EACH ROW EXECUTE FUNCTION public.check_list_completion();


--
-- Name: list_items list_items_api_write_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER list_items_api_write_trigger INSTEAD OF INSERT OR DELETE OR UPDATE ON public.list_items FOR EACH ROW EXECUTE FUNCTION public.list_items_api_write();


--
-- Name: list_item_entries on_list_item_insert; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER on_list_item_insert BEFORE INSERT ON public.list_item_entries FOR EACH ROW EXECUTE FUNCTION public.assign_list_item_position();


--
-- Name: profiles update_profiles_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_profiles_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: user_mfa_backup_codes update_user_mfa_backup_codes_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER update_user_mfa_backup_codes_updated_at BEFORE UPDATE ON public.user_mfa_backup_codes FOR EACH ROW EXECUTE FUNCTION public.update_mfa_backup_codes_timestamp();


--
-- Name: watchlist watchlist_api_write_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER watchlist_api_write_trigger INSTEAD OF INSERT OR DELETE OR UPDATE ON public.watchlist FOR EACH ROW EXECUTE FUNCTION public.watchlist_api_write();


--
-- Name: watchlist_episodes watchlist_episodes_api_write_trigger; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER watchlist_episodes_api_write_trigger INSTEAD OF INSERT OR DELETE OR UPDATE ON public.watchlist_episodes FOR EACH ROW EXECUTE FUNCTION public.watchlist_episodes_api_write();


--
-- Name: auth_audit_log auth_audit_log_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.auth_audit_log
    ADD CONSTRAINT auth_audit_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: blocked_ips blocked_ips_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.blocked_ips
    ADD CONSTRAINT blocked_ips_created_by_fkey FOREIGN KEY (created_by) REFERENCES auth.users(id) ON DELETE SET NULL;


--
-- Name: list_follows list_follows_list_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.list_follows
    ADD CONSTRAINT list_follows_list_id_fkey FOREIGN KEY (list_id) REFERENCES public.lists(id) ON DELETE CASCADE;


--
-- Name: list_follows list_follows_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.list_follows
    ADD CONSTRAINT list_follows_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: list_item_entries list_items_list_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.list_item_entries
    ADD CONSTRAINT list_items_list_id_fkey FOREIGN KEY (list_id) REFERENCES public.lists(id) ON DELETE CASCADE;


--
-- Name: list_item_entries list_items_media_catalog_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.list_item_entries
    ADD CONSTRAINT list_items_media_catalog_id_fkey FOREIGN KEY (media_catalog_id) REFERENCES public.media_catalog(id) ON DELETE RESTRICT;


--
-- Name: lists lists_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lists
    ADD CONSTRAINT lists_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: media_episodes media_episodes_media_catalog_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_episodes
    ADD CONSTRAINT media_episodes_media_catalog_id_fkey FOREIGN KEY (media_catalog_id) REFERENCES public.media_catalog(id) ON DELETE RESTRICT;


--
-- Name: media_metadata_archive media_metadata_archive_media_catalog_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_metadata_archive
    ADD CONSTRAINT media_metadata_archive_media_catalog_id_fkey FOREIGN KEY (media_catalog_id) REFERENCES public.media_catalog(id) ON DELETE RESTRICT;


--
-- Name: media_metadata_archive media_metadata_archive_media_episode_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.media_metadata_archive
    ADD CONSTRAINT media_metadata_archive_media_episode_id_fkey FOREIGN KEY (media_episode_id) REFERENCES public.media_episodes(id) ON DELETE RESTRICT;


--
-- Name: notification_check_runs notification_check_runs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.notification_check_runs
    ADD CONSTRAINT notification_check_runs_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: profiles profiles_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: push_subscriptions push_subscriptions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.push_subscriptions
    ADD CONSTRAINT push_subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: rewatch_events rewatch_events_media_catalog_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewatch_events
    ADD CONSTRAINT rewatch_events_media_catalog_id_fkey FOREIGN KEY (media_catalog_id) REFERENCES public.media_catalog(id) ON DELETE RESTRICT;


--
-- Name: rewatch_events rewatch_events_media_episode_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewatch_events
    ADD CONSTRAINT rewatch_events_media_episode_id_fkey FOREIGN KEY (media_episode_id) REFERENCES public.media_episodes(id) ON DELETE RESTRICT;


--
-- Name: rewatch_events rewatch_events_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.rewatch_events
    ADD CONSTRAINT rewatch_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: user_follows user_follows_followed_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_follows
    ADD CONSTRAINT user_follows_followed_id_fkey FOREIGN KEY (followed_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: user_follows user_follows_follower_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_follows
    ADD CONSTRAINT user_follows_follower_id_fkey FOREIGN KEY (follower_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: user_mfa_backup_codes user_mfa_backup_codes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_mfa_backup_codes
    ADD CONSTRAINT user_mfa_backup_codes_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: user_sessions user_sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_sessions
    ADD CONSTRAINT user_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: watched_episode_progress watchlist_episodes_media_episode_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.watched_episode_progress
    ADD CONSTRAINT watchlist_episodes_media_episode_id_fkey FOREIGN KEY (media_episode_id) REFERENCES public.media_episodes(id) ON DELETE RESTRICT;


--
-- Name: watched_episode_progress watchlist_episodes_watchlist_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.watched_episode_progress
    ADD CONSTRAINT watchlist_episodes_watchlist_id_fkey FOREIGN KEY (watchlist_id) REFERENCES public.watchlist_entries(id) ON DELETE CASCADE;


--
-- Name: watchlist_entries watchlist_media_catalog_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.watchlist_entries
    ADD CONSTRAINT watchlist_media_catalog_id_fkey FOREIGN KEY (media_catalog_id) REFERENCES public.media_catalog(id) ON DELETE RESTRICT;


--
-- Name: watchlist_entries watchlist_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.watchlist_entries
    ADD CONSTRAINT watchlist_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: blocked_ips Admins can manage blocked IPs; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins can manage blocked IPs" ON public.blocked_ips USING ((EXISTS ( SELECT 1
   FROM auth.users
  WHERE ((users.id = auth.uid()) AND ((users.raw_app_meta_data ->> 'is_admin'::text) = 'true'::text)))));


--
-- Name: profiles Admins can update roles; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins can update roles" ON public.profiles FOR UPDATE TO authenticated USING (public.is_admin()) WITH CHECK (public.is_admin());


--
-- Name: auth_audit_log Admins can view all audit logs; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins can view all audit logs" ON public.auth_audit_log FOR SELECT USING ((EXISTS ( SELECT 1
   FROM auth.users
  WHERE ((users.id = auth.uid()) AND ((users.raw_app_meta_data ->> 'is_admin'::text) = 'true'::text)))));


--
-- Name: profiles Admins can view all profiles; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins can view all profiles" ON public.profiles FOR SELECT TO authenticated USING (public.is_admin());


--
-- Name: watched_episode_progress Admins can view all watchlist episodes; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins can view all watchlist episodes" ON public.watched_episode_progress FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.role = 'admin'::text)))));


--
-- Name: watchlist_entries Admins can view all watchlist items; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Admins can view all watchlist items" ON public.watchlist_entries FOR SELECT TO authenticated USING ((EXISTS ( SELECT 1
   FROM public.profiles
  WHERE ((profiles.id = auth.uid()) AND (profiles.role = 'admin'::text)))));


--
-- Name: user_follows Anyone can view follows; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Anyone can view follows" ON public.user_follows FOR SELECT USING (true);


--
-- Name: profiles Anyone can view public profiles; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Anyone can view public profiles" ON public.profiles FOR SELECT USING (true);


--
-- Name: media_catalog Public can read media catalog; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Public can read media catalog" ON public.media_catalog FOR SELECT USING (true);


--
-- Name: media_episodes Public can read media episodes; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Public can read media episodes" ON public.media_episodes FOR SELECT USING (true);


--
-- Name: lists Public read lists; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Public read lists" ON public.lists FOR SELECT USING ((is_public = true));


--
-- Name: watchlist_entries Public read watchlist; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Public read watchlist" ON public.watchlist_entries FOR SELECT USING (true);


--
-- Name: auth_audit_log Service role can insert audit logs; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Service role can insert audit logs" ON public.auth_audit_log FOR INSERT WITH CHECK (true);


--
-- Name: media_metadata_archive Service role manages media metadata archive; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Service role manages media metadata archive" ON public.media_metadata_archive TO service_role USING (true) WITH CHECK (true);


--
-- Name: watched_episode_progress Users can delete own episodes; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can delete own episodes" ON public.watched_episode_progress FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.watchlist_entries
  WHERE ((watchlist_entries.id = watched_episode_progress.watchlist_id) AND (watchlist_entries.user_id = auth.uid())))));


--
-- Name: list_item_entries Users can delete own list items; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can delete own list items" ON public.list_item_entries FOR DELETE USING ((EXISTS ( SELECT 1
   FROM public.lists
  WHERE ((lists.id = list_item_entries.list_id) AND (lists.user_id = auth.uid())))));


--
-- Name: lists Users can delete own lists; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can delete own lists" ON public.lists FOR DELETE USING ((auth.uid() = user_id));


--
-- Name: profiles Users can delete own profile; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can delete own profile" ON public.profiles FOR DELETE USING ((auth.uid() = id));


--
-- Name: push_subscriptions Users can delete own push subscriptions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can delete own push subscriptions" ON public.push_subscriptions FOR DELETE TO authenticated USING ((auth.uid() = user_id));


--
-- Name: user_sessions Users can delete own sessions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can delete own sessions" ON public.user_sessions FOR DELETE USING ((auth.uid() = user_id));


--
-- Name: watchlist_entries Users can delete own watchlist; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can delete own watchlist" ON public.watchlist_entries FOR DELETE USING ((auth.uid() = user_id));


--
-- Name: list_follows Users can follow lists; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can follow lists" ON public.list_follows FOR INSERT WITH CHECK ((auth.uid() = user_id));


--
-- Name: user_follows Users can follow others; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can follow others" ON public.user_follows FOR INSERT WITH CHECK ((auth.uid() = follower_id));


--
-- Name: user_mfa_backup_codes Users can insert own backup codes; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own backup codes" ON public.user_mfa_backup_codes FOR INSERT WITH CHECK ((auth.uid() = user_id));


--
-- Name: watched_episode_progress Users can insert own episodes; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own episodes" ON public.watched_episode_progress FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.watchlist_entries
  WHERE ((watchlist_entries.id = watched_episode_progress.watchlist_id) AND (watchlist_entries.user_id = auth.uid())))));


--
-- Name: list_item_entries Users can insert own list items; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own list items" ON public.list_item_entries FOR INSERT WITH CHECK ((EXISTS ( SELECT 1
   FROM public.lists
  WHERE ((lists.id = list_item_entries.list_id) AND (lists.user_id = auth.uid())))));


--
-- Name: lists Users can insert own lists; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own lists" ON public.lists FOR INSERT WITH CHECK ((auth.uid() = user_id));


--
-- Name: profiles Users can insert own profile; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own profile" ON public.profiles FOR INSERT WITH CHECK ((auth.uid() = id));


--
-- Name: push_subscriptions Users can insert own push subscriptions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own push subscriptions" ON public.push_subscriptions FOR INSERT TO authenticated WITH CHECK ((auth.uid() = user_id));


--
-- Name: user_sessions Users can insert own sessions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own sessions" ON public.user_sessions FOR INSERT WITH CHECK ((auth.uid() = user_id));


--
-- Name: watchlist_entries Users can insert own watchlist; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can insert own watchlist" ON public.watchlist_entries FOR INSERT WITH CHECK ((auth.uid() = user_id));


--
-- Name: list_follows Users can unfollow lists; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can unfollow lists" ON public.list_follows FOR DELETE USING ((auth.uid() = user_id));


--
-- Name: user_follows Users can unfollow others; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can unfollow others" ON public.user_follows FOR DELETE USING ((auth.uid() = follower_id));


--
-- Name: user_mfa_backup_codes Users can update own backup codes; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own backup codes" ON public.user_mfa_backup_codes FOR UPDATE USING ((auth.uid() = user_id));


--
-- Name: watched_episode_progress Users can update own episodes; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own episodes" ON public.watched_episode_progress FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.watchlist_entries
  WHERE ((watchlist_entries.id = watched_episode_progress.watchlist_id) AND (watchlist_entries.user_id = auth.uid())))));


--
-- Name: list_item_entries Users can update own list items; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own list items" ON public.list_item_entries FOR UPDATE USING ((EXISTS ( SELECT 1
   FROM public.lists
  WHERE ((lists.id = list_item_entries.list_id) AND (lists.user_id = auth.uid())))));


--
-- Name: lists Users can update own lists; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own lists" ON public.lists FOR UPDATE USING ((auth.uid() = user_id));


--
-- Name: profiles Users can update own profile; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own profile" ON public.profiles FOR UPDATE TO authenticated USING ((auth.uid() = id));


--
-- Name: push_subscriptions Users can update own push subscriptions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own push subscriptions" ON public.push_subscriptions FOR UPDATE TO authenticated USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));


--
-- Name: user_sessions Users can update own sessions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own sessions" ON public.user_sessions FOR UPDATE USING ((auth.uid() = user_id));


--
-- Name: watchlist_entries Users can update own watchlist; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can update own watchlist" ON public.watchlist_entries FOR UPDATE USING ((auth.uid() = user_id));


--
-- Name: auth_audit_log Users can view own audit logs; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own audit logs" ON public.auth_audit_log FOR SELECT USING ((auth.uid() = user_id));


--
-- Name: user_mfa_backup_codes Users can view own backup codes; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own backup codes" ON public.user_mfa_backup_codes FOR SELECT USING ((auth.uid() = user_id));


--
-- Name: watched_episode_progress Users can view own episodes; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own episodes" ON public.watched_episode_progress FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.watchlist_entries
  WHERE ((watchlist_entries.id = watched_episode_progress.watchlist_id) AND (watchlist_entries.user_id = auth.uid())))));


--
-- Name: list_follows Users can view own list follows; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own list follows" ON public.list_follows FOR SELECT USING ((auth.uid() = user_id));


--
-- Name: profiles Users can view own profile; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own profile" ON public.profiles FOR SELECT TO authenticated USING ((auth.uid() = id));


--
-- Name: push_subscriptions Users can view own push subscriptions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own push subscriptions" ON public.push_subscriptions FOR SELECT TO authenticated USING ((auth.uid() = user_id));


--
-- Name: user_sessions Users can view own sessions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own sessions" ON public.user_sessions FOR SELECT USING ((auth.uid() = user_id));


--
-- Name: watchlist_entries Users can view own watchlist; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view own watchlist" ON public.watchlist_entries FOR SELECT USING ((auth.uid() = user_id));


--
-- Name: list_follows Users can view public list follows; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view public list follows" ON public.list_follows FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.lists
  WHERE ((lists.id = list_follows.list_id) AND (lists.is_public = true)))));


--
-- Name: list_item_entries Users can view public list items; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view public list items" ON public.list_item_entries FOR SELECT USING ((EXISTS ( SELECT 1
   FROM public.lists
  WHERE ((lists.id = list_item_entries.list_id) AND ((lists.is_public = true) OR (lists.user_id = auth.uid()))))));


--
-- Name: lists Users can view public lists; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view public lists" ON public.lists FOR SELECT USING (((is_public = true) OR (auth.uid() = user_id)));


--
-- Name: rewatch_events Users can view their own rewatch events; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users can view their own rewatch events" ON public.rewatch_events FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));


--
-- Name: user_follows Users manage own follows; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users manage own follows" ON public.user_follows USING ((auth.uid() = follower_id)) WITH CHECK ((auth.uid() = follower_id));


--
-- Name: profiles Users manage own profile; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users manage own profile" ON public.profiles USING ((auth.uid() = id)) WITH CHECK ((auth.uid() = id));


--
-- Name: watchlist_entries Users manage own watchlist; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users manage own watchlist" ON public.watchlist_entries USING ((auth.uid() = user_id)) WITH CHECK ((auth.uid() = user_id));


--
-- Name: auth_audit_log; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.auth_audit_log ENABLE ROW LEVEL SECURITY;

--
-- Name: blocked_ips; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.blocked_ips ENABLE ROW LEVEL SECURITY;

--
-- Name: list_follows; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.list_follows ENABLE ROW LEVEL SECURITY;

--
-- Name: list_item_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.list_item_entries ENABLE ROW LEVEL SECURITY;

--
-- Name: lists; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.lists ENABLE ROW LEVEL SECURITY;

--
-- Name: media_catalog; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.media_catalog ENABLE ROW LEVEL SECURITY;

--
-- Name: media_episodes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.media_episodes ENABLE ROW LEVEL SECURITY;

--
-- Name: media_metadata_archive; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.media_metadata_archive ENABLE ROW LEVEL SECURITY;

--
-- Name: notification_check_runs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.notification_check_runs ENABLE ROW LEVEL SECURITY;

--
-- Name: profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: push_subscriptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

--
-- Name: rewatch_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.rewatch_events ENABLE ROW LEVEL SECURITY;

--
-- Name: user_follows; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_follows ENABLE ROW LEVEL SECURITY;

--
-- Name: user_mfa_backup_codes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_mfa_backup_codes ENABLE ROW LEVEL SECURITY;

--
-- Name: user_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.user_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: watched_episode_progress; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.watched_episode_progress ENABLE ROW LEVEL SECURITY;

--
-- Name: watchlist_entries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.watchlist_entries ENABLE ROW LEVEL SECURITY;

--
-- PostgreSQL database dump complete
--

