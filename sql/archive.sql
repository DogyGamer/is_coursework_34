-- Архив хранится рядом с экземпляром. Недоступность проверяют также
-- cp_available, cp_catalog, cp_booking_guard и cp_loan_guard через working.
ALTER TABLE cp_asset
    ADD COLUMN IF NOT EXISTS incomplete boolean NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS archived_at timestamptz,
    ADD COLUMN IF NOT EXISTS archive_reason text,
    ADD COLUMN IF NOT EXISTS version int NOT NULL DEFAULT 1;

CREATE UNIQUE INDEX IF NOT EXISTS cp_inventory_number ON cp_asset(cp_key(inventory_no));
CREATE UNIQUE INDEX IF NOT EXISTS cp_model_name ON cp_item(kind, cp_key(model));
CREATE INDEX IF NOT EXISTS cp_asset_model ON cp_asset(item_id) WHERE archived_at IS NULL;

CREATE OR REPLACE FUNCTION cp_asset_state() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.archived_at IS NOT NULL AND
       (NEW.working OR coalesce(btrim(NEW.archive_reason), '')='') THEN
        RAISE EXCEPTION 'Для списания нужна причина. Архивный экземпляр нельзя выдать';
    END IF;
    IF NEW.working OR NEW.archived_at IS NOT NULL THEN NEW.incomplete := false; END IF;
    IF TG_OP='UPDATE' THEN NEW.version := OLD.version + 1; END IF;
    RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER asset_state BEFORE INSERT OR UPDATE ON cp_asset
FOR EACH ROW EXECUTE FUNCTION cp_asset_state();

-- Устройства ведём по количеству. Модель оборудования остаётся в справочнике
-- склада, даже если последний экземпляр вывели из эксплуатации.
CREATE OR REPLACE VIEW cp_models AS
SELECT m.*, m.kind='equipment'
    AND EXISTS (SELECT FROM cp_asset a WHERE a.item_id=m.id AND a.archived_at IS NOT NULL)
    AND NOT EXISTS (SELECT FROM cp_asset a WHERE a.item_id=m.id AND a.archived_at IS NULL)
    AS retired
FROM cp_item m;

-- Новую заявку нельзя отправить со старой формы после списания всей модели.
CREATE OR REPLACE FUNCTION cp_catalog_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP='INSERT' OR (OLD.status='pending' AND NEW.status='approved') OR
        (OLD.item_id,OLD.quantity,OLD.reason,OLD.period)
            IS DISTINCT FROM (NEW.item_id,NEW.quantity,NEW.reason,NEW.period) THEN
        PERFORM 1 FROM cp_item WHERE id=NEW.item_id FOR SHARE;
        IF EXISTS (SELECT FROM cp_models WHERE id=NEW.item_id AND retired) THEN
            RAISE EXCEPTION 'Все экземпляры в архиве. Выберите другую модель';
        END IF;
    END IF;
    RETURN NEW;
END $$;
CREATE OR REPLACE TRIGGER catalog_guard BEFORE INSERT OR UPDATE ON cp_request
FOR EACH ROW EXECUTE FUNCTION cp_catalog_guard();

-- Учитываем только брони без выдачи. Истёкшие брони остаются в истории.
CREATE OR REPLACE FUNCTION cp_reservations(p_asset int) RETURNS text LANGUAGE sql STABLE AS $$
    SELECT coalesce(string_agg(request_id::text, ',' ORDER BY request_id), '')
    FROM cp_booking_state WHERE asset_id=p_asset AND state='reserved'
$$;

CREATE OR REPLACE PROCEDURE cp_archive(p_office int, p_asset int, p_version int,
                                        p_reservations text, p_last boolean, p_reason text)
LANGUAGE plpgsql AS $$
DECLARE
    a cp_asset;
    req int;
    last_asset boolean;
BEGIN
    -- Два списания одной модели не должны пропустить последний экземпляр.
    PERFORM 1 FROM cp_item m JOIN cp_asset x ON x.item_id=m.id
    WHERE x.id=p_asset AND x.office_id=p_office FOR NO KEY UPDATE OF m;
    -- Сначала заявки, затем экземпляр. Такой же порядок у cp_book и cp_give.
    PERFORM 1 FROM cp_request r JOIN cp_asset x ON x.item_id=r.item_id
    WHERE x.id=p_asset AND x.office_id=p_office AND r.status IN ('approved','waiting')
        AND (r.period IS NULL OR upper(r.period)>statement_timestamp())
    ORDER BY r.id FOR UPDATE OF r;

    SELECT * INTO a FROM cp_asset WHERE id=p_asset AND office_id=p_office FOR UPDATE;
    IF NOT FOUND OR a.version<>p_version OR a.archived_at IS NOT NULL THEN
        RAISE EXCEPTION 'Данные экземпляра изменились. Откройте его заново';
    END IF;
    IF EXISTS (SELECT FROM cp_loan WHERE asset_id=p_asset AND returned_at IS NULL) THEN
        RAISE EXCEPTION 'Перед списанием примите оборудование у сотрудника';
    END IF;
    IF cp_reservations(p_asset) IS DISTINCT FROM p_reservations THEN
        RAISE EXCEPTION 'Список броней изменился. Проверьте заявки перед списанием';
    END IF;

    UPDATE cp_asset SET working=false, archived_at=clock_timestamp(), archive_reason=p_reason
    WHERE id=p_asset;
    SELECT retired INTO last_asset FROM cp_models WHERE id=a.item_id;

    IF last_asset IS DISTINCT FROM p_last THEN
        RAISE EXCEPTION 'Количество экземпляров изменилось. Проверьте списание заново';
    END IF;

    FOR req IN
        SELECT r.id FROM cp_request r
        WHERE r.item_id=a.item_id AND r.status IN ('approved','waiting')
          AND (r.period IS NULL OR upper(r.period)>statement_timestamp())
          AND (last_asset OR EXISTS (
              SELECT FROM cp_booking b WHERE b.request_id=r.id
                AND b.asset_id=p_asset AND b.released_at IS NULL
          ))
        ORDER BY r.id
    LOOP
        UPDATE cp_booking SET released_at=clock_timestamp()
        WHERE request_id=req AND asset_id=p_asset AND released_at IS NULL;
        CALL cp_wait(req, 'Экземпляр ' || a.inventory_no || ' списан. ' ||
            CASE WHEN last_asset THEN 'На момент списания замены не было.'
                 ELSE 'Нужна замена.' END);
    END LOOP;
END $$;
