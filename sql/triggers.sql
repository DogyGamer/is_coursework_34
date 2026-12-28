-- Приложение выставляет SET LOCAL cp.actor в начале транзакции.
CREATE FUNCTION cp_actor() RETURNS int LANGUAGE plpgsql STABLE AS $$
DECLARE
    actor int := nullif(current_setting('cp.actor', true), '')::int;
BEGIN
    IF actor IS NULL OR NOT EXISTS (SELECT FROM cp_employee WHERE id = actor) THEN
        RAISE EXCEPTION 'Не указан сотрудник';
    END IF;
    RETURN actor;
END $$;

CREATE FUNCTION cp_keeper_office() RETURNS int LANGUAGE plpgsql STABLE AS $$
DECLARE
    result int;
BEGIN
    SELECT office_id INTO result FROM cp_employee
    WHERE id = cp_actor() AND is_keeper;
    IF NOT FOUND THEN RAISE EXCEPTION 'Нужен ответственный за выдачу'; END IF;
    RETURN result;
END $$;

CREATE FUNCTION cp_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO cp_log(actor_id, relation_name, action, before_row, after_row)
    VALUES (cp_actor(), TG_TABLE_NAME, TG_OP, to_jsonb(OLD), to_jsonb(NEW));
    RETURN NULL;
END $$;

\ir guards.sql

CREATE TRIGGER inventory_guard BEFORE INSERT OR UPDATE ON cp_stock
FOR EACH ROW EXECUTE FUNCTION cp_inventory_guard();
CREATE TRIGGER inventory_guard BEFORE INSERT OR UPDATE ON cp_asset
FOR EACH ROW EXECUTE FUNCTION cp_inventory_guard();

CREATE TRIGGER request_guard BEFORE INSERT OR UPDATE ON cp_request
FOR EACH ROW EXECUTE FUNCTION cp_request_guard();

CREATE TRIGGER decision_guard AFTER INSERT ON cp_decision
FOR EACH ROW EXECUTE FUNCTION cp_decision_guard();

CREATE TRIGGER booking_guard BEFORE INSERT OR UPDATE OF released_at ON cp_booking
FOR EACH ROW EXECUTE FUNCTION cp_booking_guard();

CREATE FUNCTION cp_issue_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    r cp_request;
    k text;
BEGIN
    SELECT * INTO STRICT r FROM cp_request WHERE id = NEW.request_id FOR UPDATE;
    IF r.status NOT IN ('approved','waiting') OR NEW.keeper_id <> cp_actor()
       OR NEW.office_id <> cp_keeper_office() THEN
        RAISE EXCEPTION 'Проверьте согласование и офис выдачи';
    END IF;
    SELECT kind INTO k FROM cp_item WHERE id = r.item_id;
    IF k = 'device' THEN
        IF NEW.act_path IS NOT NULL
            THEN RAISE EXCEPTION 'Акт для устройства не нужен'; END IF;
        UPDATE cp_stock SET quantity = quantity - r.quantity
        WHERE office_id = NEW.office_id AND item_id = r.item_id
            AND quantity >= r.quantity;
        IF NOT FOUND THEN RAISE EXCEPTION 'Не хватает устройств в офисе'; END IF;
    ELSIF NEW.act_path IS NULL THEN
        RAISE EXCEPTION 'Приложите акт приёма-передачи';
    ELSIF r.period IS NOT NULL AND NOT (r.period @> NEW.issued_at) THEN
        RAISE EXCEPTION 'Сейчас выдача вне срока брони';
    END IF;
    UPDATE cp_request SET status = 'issued', wait_reason = NULL WHERE id = r.id;
    RETURN NULL;
END $$;

CREATE TRIGGER issue_guard AFTER INSERT ON cp_issue
FOR EACH ROW EXECUTE FUNCTION cp_issue_guard();

-- Сначала вставляется сама выдача и только затем её состав.
CREATE FUNCTION cp_check_count() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.act_path IS NOT NULL AND
       (SELECT count(*) FROM cp_loan WHERE request_id = NEW.request_id)
       <> (SELECT quantity FROM cp_request WHERE id = NEW.request_id)
       THEN RAISE EXCEPTION 'Количество экземпляров не совпадает с запросом';
    END IF;
    RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER check_count AFTER INSERT ON cp_issue
DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION cp_check_count();

CREATE TRIGGER loan_guard BEFORE INSERT OR UPDATE ON cp_loan
FOR EACH ROW EXECUTE FUNCTION cp_loan_guard();

CREATE TRIGGER after_return AFTER UPDATE ON cp_loan
FOR EACH ROW WHEN (NEW.returned_at IS NOT NULL) EXECUTE FUNCTION cp_after_return();

CREATE FUNCTION cp_receipt_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT FROM cp_request
    WHERE id = NEW.request_id AND employee_id = cp_actor())
        THEN RAISE EXCEPTION 'Ответить может только получатель'; END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER receipt_guard BEFORE INSERT OR UPDATE ON cp_receipt
FOR EACH ROW EXECUTE FUNCTION cp_receipt_guard();

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['cp_item','cp_stock','cp_asset','cp_request','cp_decision',
        'cp_booking','cp_issue','cp_loan','cp_receipt'] LOOP
        EXECUTE format(
            'CREATE TRIGGER write_log AFTER INSERT OR UPDATE OR DELETE ON %I
                        FOR EACH ROW EXECUTE FUNCTION cp_audit()', t);
    END LOOP;
END $$;

-- Изменения в истории оформляются новыми событиями.
CREATE FUNCTION cp_protect() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'Нельзя переписывать историю в %', TG_TABLE_NAME;
END $$;
CREATE TRIGGER keep_kind BEFORE UPDATE OF kind ON cp_item
FOR EACH ROW EXECUTE FUNCTION cp_protect();
CREATE TRIGGER keep_decision BEFORE UPDATE OR DELETE ON cp_decision
FOR EACH ROW EXECUTE FUNCTION cp_protect();
CREATE TRIGGER keep_issue BEFORE UPDATE OR DELETE ON cp_issue
FOR EACH ROW EXECUTE FUNCTION cp_protect();
CREATE TRIGGER keep_log BEFORE UPDATE OR DELETE ON cp_log
FOR EACH ROW EXECUTE FUNCTION cp_protect();
CREATE TRIGGER keep_loan BEFORE DELETE ON cp_loan
FOR EACH ROW EXECUTE FUNCTION cp_protect();
CREATE TRIGGER keep_booking BEFORE DELETE OR UPDATE
    OF id, request_id, asset_id, period, keeper_id, booked_at
ON cp_booking FOR EACH ROW EXECUTE FUNCTION cp_protect();
CREATE TRIGGER keep_receipt BEFORE DELETE OR UPDATE OF request_id, received_at
ON cp_receipt FOR EACH ROW EXECUTE FUNCTION cp_protect();
CREATE TRIGGER keep_request BEFORE DELETE ON cp_request
FOR EACH ROW EXECUTE FUNCTION cp_protect();
CREATE TRIGGER keep_stock BEFORE DELETE ON cp_stock
FOR EACH ROW EXECUTE FUNCTION cp_protect();
CREATE TRIGGER keep_asset BEFORE DELETE ON cp_asset
FOR EACH ROW EXECUTE FUNCTION cp_protect();
