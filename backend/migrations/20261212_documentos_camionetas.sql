-- 12-dic-2026 · Guardar cada versión y registrar quién la subió o la quitó.
BEGIN;

CREATE TABLE IF NOT EXISTS documentos_camionetas (
    id SERIAL PRIMARY KEY,
    camioneta_id INTEGER NOT NULL REFERENCES camionetas (id),
    serie UUID NOT NULL,
    tipo VARCHAR(25) NOT NULL CHECK (tipo IN ('circulacion', 'poliza', 'verificacion', 'licencia', 'servicio', 'otro')),
    archivo_clave TEXT NOT NULL UNIQUE,
    archivo_nombre VARCHAR(255) NOT NULL,
    archivo_tipo VARCHAR(30) NOT NULL CHECK (archivo_tipo IN ('application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/gif')),
    fecha_documento DATE NOT NULL,
    fecha_vencimiento DATE,
    chofer VARCHAR(150),
    notas VARCHAR(2000),
    subido_por INTEGER NOT NULL,
    subido_en TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    oculto BOOLEAN NOT NULL DEFAULT FALSE,
    ocultado_por INTEGER,
    ocultado_en TIMESTAMPTZ,
    CHECK (CASE WHEN tipo = 'licencia' THEN chofer IS NOT NULL ELSE chofer IS NULL END),
    CHECK (fecha_vencimiento IS NULL OR fecha_vencimiento >= fecha_documento),
    CHECK (NOT oculto OR (ocultado_por IS NOT NULL AND ocultado_en IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS documentos_camionetas_camioneta_id_idx
    ON documentos_camionetas (camioneta_id, id DESC);

-- 12-dic-2026 · Conservar quién quitó o recuperó cada documento y cuándo, por cada cambio.
CREATE TABLE IF NOT EXISTS documentos_camionetas_movimientos (
    id SERIAL PRIMARY KEY,
    documento_id INTEGER NOT NULL REFERENCES documentos_camionetas (id),
    oculto BOOLEAN NOT NULL,
    usuario INTEGER NOT NULL,
    fecha TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

COMMIT;
