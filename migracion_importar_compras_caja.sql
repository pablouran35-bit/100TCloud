CREATE TABLE IF NOT EXISTS compras_importadas_caja (
    id_caja BIGINT PRIMARY KEY,
    producto_id BIGINT REFERENCES productos(id),
    proveedor_id BIGINT REFERENCES proveedores(id),
    unidad TEXT,
    fecha_precio DATE,
    tipo TEXT NOT NULL,
    moneda TEXT,
    precio_unitario NUMERIC,
    cantidad NUMERIC,
    origen JSONB NOT NULL,
    archivo TEXT NOT NULL,
    usuario_id BIGINT NOT NULL REFERENCES usuarios(id),
    importado_en TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE INDEX IF NOT EXISTS compras_importadas_caja_precios_idx
    ON compras_importadas_caja (producto_id, fecha_precio DESC)
    WHERE precio_unitario IS NOT NULL;

ALTER TABLE precios_referencia_productos
    ADD COLUMN IF NOT EXISTS id_caja_precio BIGINT REFERENCES compras_importadas_caja(id_caja);

CREATE OR REPLACE FUNCTION conservar_origen_precio_caja() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.id_caja_precio IS NOT DISTINCT FROM OLD.id_caja_precio
        AND NEW.actualizado_en IS DISTINCT FROM OLD.actualizado_en THEN
        NEW.id_caja_precio := NULL;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS conservar_origen_precio_caja ON precios_referencia_productos;
CREATE TRIGGER conservar_origen_precio_caja BEFORE UPDATE ON precios_referencia_productos
    FOR EACH ROW EXECUTE FUNCTION conservar_origen_precio_caja();
