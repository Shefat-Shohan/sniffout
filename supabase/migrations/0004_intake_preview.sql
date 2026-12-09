-- Likely matches on /match before the email step (POST /api/match-preview).
-- The preview reads the owner's ZIP point through PostgREST, which can't return a geography, so expose
-- lat and lng as computed columns, the same way 0002 does for metros and intakes:
--   GET zip_centroids?zip=eq.78704&select=zip,lat,lng
--
-- zip_centroids must hold the US Census ZIP centroids before launch (8 Jan). Without a row for the
-- owner's ZIP the preview shows a count only ("we'll check distances by hand"), and intakes get no
-- location for ops matching. One way to load them, from the Census Gazetteer ZCTA file
-- (columns GEOID, INTPTLAT, INTPTLONG) copied into a staging table:
--   insert into zip_centroids (zip, location)
--   select geoid, st_setsrid(st_makepoint(intptlong, intptlat), 4326)::geography from staging_zcta
--   on conflict (zip) do update set location = excluded.location;
create or replace function lat(z zip_centroids) returns double precision language sql stable as $$ select st_y(z.location::geometry) $$;
create or replace function lng(z zip_centroids) returns double precision language sql stable as $$ select st_x(z.location::geometry) $$;
