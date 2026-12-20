-- 20-dic-2026 · El camino de regreso: deja en Planta la campaña como esté en Operación, con lo nuevo. Todo o nada.
-- Antes: sacar un respaldo de campana_control. Recibe el mismo formato que sacar.sql (Operación: scripts/campana-exportar.ts).
--   psql "$DATABASE_PUBLIC_URL" -X -v ON_ERROR_STOP=1 -v archivo=campana-operacion.json -f regresar.sql
\set datos `cat :'archivo'`
BEGIN;
LOCK TABLE campana_control IN SHARE ROW EXCLUSIVE MODE;
CREATE TEMP TABLE llega ON COMMIT DROP AS
  SELECT * FROM json_to_recordset(:'datos') AS x(year int, week int, area text, status text, note text, created_at timestamptz, updated_at timestamptz);
DO $$ BEGIN
  IF (SELECT count(*) FROM llega) < (SELECT count(*) FROM campana_control) * 0.9 THEN RAISE EXCEPTION 'Llegan muchas menos filas de las que hay: no se toca nada.'; END IF;
END $$;
DELETE FROM campana_control c WHERE NOT EXISTS (SELECT 1 FROM llega l WHERE (l.year, l.week, l.area) = (c.year, c.week, c.area::text));
INSERT INTO campana_control (year, quarter, area, week, status, note, created_at, updated_at)
  SELECT jsonb_populate.year, jsonb_populate.quarter, jsonb_populate.area, jsonb_populate.week, jsonb_populate.status, jsonb_populate.note, jsonb_populate.created_at, jsonb_populate.updated_at
  FROM llega l, LATERAL jsonb_populate_record(NULL::campana_control, to_jsonb(l) || jsonb_build_object('quarter', least(ceil(l.week / 13.0)::int, 4))) jsonb_populate
ON CONFLICT (year, quarter, area, week) DO UPDATE SET status = EXCLUDED.status, note = EXCLUDED.note, updated_at = EXCLUDED.updated_at;
DO $$ BEGIN
  IF EXISTS (SELECT year, week, area, status, coalesce(note, '') FROM llega EXCEPT SELECT year, week, area::text, status::text, coalesce(note, '') FROM campana_control)
    OR (SELECT count(*) FROM llega) <> (SELECT count(*) FROM campana_control) THEN RAISE EXCEPTION 'No quedó igual: no se toca nada.'; END IF;
END $$;
SELECT count(*) AS iguales FROM campana_control;
COMMIT;
