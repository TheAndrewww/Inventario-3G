-- 20-dic-2026 · Saca la campaña de control de Planta tal como la recibe Operación (scripts/campana-traer.ts). Solo lee.
--   psql "$DATABASE_PUBLIC_URL" -X -q -A -t -f sacar.sql > campana-planta.json
BEGIN READ ONLY;
SELECT coalesce(json_agg(x ORDER BY x.year, x.week, x.area), '[]') FROM (
  SELECT c.year, c.week, c.area, c.status, c.note, c.created_at, c.updated_at, k.valor::json AS registro
  FROM campana_control c
  LEFT JOIN configuracion k ON k.clave = 'taller-correcciones:campana:' || c.year || '-' || c.quarter || '-' || c.area || '-' || c.week) x;
COMMIT;
