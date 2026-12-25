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

CREATE FUNCTION cp_inventory_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    k text;
BEGIN
    IF NEW.office_id <> cp_keeper_office() THEN
        RAISE EXCEPTION 'Менять наличие можно только в своём офисе';
    END IF;
    IF TG_OP = 'UPDATE'
        AND (OLD.office_id, OLD.item_id) <> (NEW.office_id, NEW.item_id) THEN
        RAISE EXCEPTION 'Нельзя подменить офис или модель';
    END IF;
    SELECT kind INTO k FROM cp_item WHERE id = NEW.item_id;
    IF (TG_TABLE_NAME = 'cp_asset') <> (k = 'equipment') THEN
        RAISE EXCEPTION 'Неверный способ учёта позиции';
    END IF;
    IF TG_TABLE_NAME = 'cp_asset' AND TG_OP = 'UPDATE' THEN
        IF NEW.inventory_no <> OLD.inventory_no OR NEW.id <> OLD.id THEN
            RAISE EXCEPTION 'Нельзя изменить номер экземпляра';
        END IF;
        IF EXISTS (SELECT FROM cp_loan
        WHERE asset_id = OLD.id AND returned_at IS NULL) THEN
            RAISE EXCEPTION 'Сначала нужно принять оборудование';
        END IF;
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER inventory_guard BEFORE INSERT OR UPDATE ON cp_stock
FOR EACH ROW EXECUTE FUNCTION cp_inventory_guard();
CREATE TRIGGER inventory_guard BEFORE INSERT OR UPDATE ON cp_asset
FOR EACH ROW EXECUTE FUNCTION cp_inventory_guard();

CREATE FUNCTION cp_request_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    edited boolean := false;
BEGIN
    IF NEW.period IS NOT NULL AND EXISTS (
        SELECT FROM cp_item WHERE id = NEW.item_id AND kind = 'device'
    ) THEN RAISE EXCEPTION 'Устройства выдаём без срока и без возврата'; END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.employee_id <> cp_actor() OR NEW.status <> 'pending'
            OR NEW.revision <> 1 THEN
            RAISE EXCEPTION 'Новый запрос отправляет сам сотрудник на согласование';
        END IF;
    ELSE
        IF OLD.status IN ('issued','cancelled')
            OR NEW.employee_id <> OLD.employee_id
           OR NEW.id <> OLD.id OR NEW.created_at <> OLD.created_at
               OR NEW.revision <> OLD.revision THEN
            RAISE EXCEPTION 'Этот запрос нельзя изменить';
        END IF;
        edited := (NEW.item_id, NEW.quantity, NEW.reason, NEW.period)
            IS DISTINCT FROM (OLD.item_id, OLD.quantity, OLD.reason, OLD.period);
        IF edited OR NEW.status = 'cancelled' THEN
            IF cp_actor() <> OLD.employee_id
                THEN RAISE EXCEPTION 'Чужой запрос'; END IF;
            UPDATE cp_booking SET released_at = clock_timestamp()
            WHERE request_id = OLD.id AND released_at IS NULL;
            NEW.wait_reason := NULL;
            IF edited THEN
                NEW.revision := OLD.revision + 1;
                NEW.status := 'pending';
            END IF;
        ELSIF NEW.status IN ('approved','rejected') THEN
            IF OLD.status NOT IN ('pending','waiting') OR NOT EXISTS (
                SELECT FROM cp_decision WHERE request_id = OLD.id
                    AND revision = OLD.revision
                AND approved = (NEW.status = 'approved')
            ) THEN RAISE EXCEPTION 'Нет решения по этой версии'; END IF;
        ELSIF NEW.status = 'waiting' AND OLD.status IN ('approved','waiting') THEN
            PERFORM cp_keeper_office();
        ELSIF NEW.status = 'issued' AND OLD.status IN ('approved','waiting') THEN
            IF NOT EXISTS (SELECT FROM cp_issue WHERE request_id = OLD.id) THEN
                RAISE EXCEPTION 'Нет записи о выдаче';
            END IF;
        ELSE
            RAISE EXCEPTION 'Недопустимый переход между статусами';
        END IF;
    END IF;
    IF TG_OP = 'INSERT' OR edited THEN
        IF upper(NEW.period) <= statement_timestamp()
            THEN RAISE EXCEPTION 'Срок уже прошёл'; END IF;
        IF NOT EXISTS (SELECT FROM cp_employee
        WHERE id = NEW.employee_id AND manager_id IS NOT NULL)
            THEN RAISE EXCEPTION 'Для сотрудника не задан руководитель'; END IF;
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER request_guard BEFORE INSERT OR UPDATE ON cp_request
FOR EACH ROW EXECUTE FUNCTION cp_request_guard();

CREATE FUNCTION cp_decision_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    r cp_request;
BEGIN
    SELECT * INTO STRICT r FROM cp_request WHERE id = NEW.request_id FOR UPDATE;
    IF r.status <> 'pending' OR r.revision <> NEW.revision THEN
        RAISE EXCEPTION 'Запрос уже рассмотрен или изменился';
    END IF;
    IF NEW.manager_id <> cp_actor() OR NEW.manager_id = r.employee_id
        OR NOT EXISTS (
        SELECT FROM cp_employee WHERE id = r.employee_id
            AND manager_id = NEW.manager_id
    ) THEN RAISE EXCEPTION 'Решение принимает руководитель сотрудника'; END IF;
    UPDATE cp_request
    SET status = CASE WHEN NEW.approved THEN 'approved' ELSE 'rejected' END
    WHERE id = r.id;
    RETURN NULL;
END $$;

CREATE TRIGGER decision_guard AFTER INSERT ON cp_decision
FOR EACH ROW EXECUTE FUNCTION cp_decision_guard();

CREATE FUNCTION cp_booking_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    r cp_request;
    a cp_asset;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF OLD.released_at IS NOT NULL OR NEW.released_at IS NULL THEN
            RAISE EXCEPTION 'Снятую бронь нельзя восстановить';
        END IF;
        IF NOT EXISTS (SELECT FROM cp_request
        WHERE id=OLD.request_id AND employee_id=cp_actor())
           AND NOT EXISTS (SELECT FROM cp_asset x
               JOIN cp_employee e USING (office_id)
                           WHERE x.id=OLD.asset_id
                           AND e.id=cp_actor() AND e.is_keeper)
           THEN RAISE EXCEPTION 'Нельзя снимать чужую бронь'; END IF;
        IF EXISTS (SELECT FROM cp_loan WHERE request_id=OLD.request_id
                   AND asset_id=OLD.asset_id AND returned_at IS NULL)
           THEN RAISE EXCEPTION 'Оборудование ещё не вернули'; END IF;
        RETURN NEW;
    END IF;
    SELECT * INTO STRICT r FROM cp_request WHERE id = NEW.request_id FOR UPDATE;
    SELECT * INTO STRICT a FROM cp_asset WHERE id = NEW.asset_id FOR UPDATE;
    IF r.status NOT IN ('approved','waiting') OR r.period IS NULL
       OR upper(r.period) <= statement_timestamp() THEN
        RAISE EXCEPTION
            'Нужен согласованный запрос с действующим или будущим периодом';
    END IF;
    IF a.office_id <> cp_keeper_office()
        OR a.item_id <> r.item_id OR NOT a.working THEN
        RAISE EXCEPTION 'Не подходит офис, модель или состояние экземпляра';
    END IF;
    IF (SELECT count(*) FROM cp_booking
    WHERE request_id = r.id AND released_at IS NULL) >= r.quantity
       OR EXISTS (SELECT FROM cp_booking b JOIN cp_asset x ON x.id = b.asset_id
                  WHERE b.request_id = r.id AND b.released_at IS NULL
                      AND x.office_id <> a.office_id)
       THEN RAISE EXCEPTION
           'Для одной выдачи выбираем нужное количество из одного офиса'; END IF;
    IF EXISTS (
        SELECT FROM cp_loan l JOIN cp_request q ON q.id = l.request_id
        WHERE l.asset_id = a.id AND l.returned_at IS NULL
          AND (q.period IS NULL OR upper(q.period) <= statement_timestamp()
              OR q.period && r.period)
    ) THEN RAISE EXCEPTION
        'Экземпляр выдан бессрочно, на этот период или просрочен'; END IF;
    -- Начало запрошенного периода может быть в прошлом. Неявка по старой
    -- брони не должна мешать выдаче в оставшуюся часть нового периода.
    UPDATE cp_booking b SET released_at = clock_timestamp()
    WHERE b.asset_id = a.id AND b.released_at IS NULL
        AND upper(b.period) <= statement_timestamp()
      AND b.period && r.period
          AND NOT EXISTS (SELECT FROM cp_issue i WHERE i.request_id=b.request_id);
    NEW.period := r.period;
    NEW.keeper_id := cp_actor();
    NEW.released_at := NULL;
    IF r.status = 'waiting' THEN
        UPDATE cp_request SET status = 'approved', wait_reason = NULL
        WHERE id = r.id;
    END IF;
    RETURN NEW;
END $$;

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

CREATE FUNCTION cp_loan_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    r cp_request;
    a cp_asset;
    i cp_issue;
BEGIN
    SELECT * INTO STRICT r FROM cp_request WHERE id = NEW.request_id;
    SELECT * INTO STRICT i FROM cp_issue WHERE request_id = r.id;
    SELECT * INTO STRICT a FROM cp_asset WHERE id = NEW.asset_id FOR UPDATE;
    IF TG_OP = 'INSERT' THEN
        IF a.office_id <> i.office_id OR a.item_id <> r.item_id OR NOT a.working
           OR i.keeper_id <> cp_actor() OR NEW.returned_at IS NOT NULL
               OR NEW.requested_at IS NOT NULL
           OR (SELECT count(*) FROM cp_loan WHERE request_id = r.id) >= r.quantity
           THEN RAISE EXCEPTION
               'Неверный состав выдачи или неисправный экземпляр'; END IF;
        IF r.period IS NOT NULL AND NOT EXISTS (
            SELECT FROM cp_booking WHERE request_id = r.id AND asset_id = a.id
            AND released_at IS NULL AND period @> i.issued_at
        ) THEN RAISE EXCEPTION 'Нет брони на этот экземпляр'; END IF;
        IF r.period IS NULL AND EXISTS (
            SELECT FROM cp_booking WHERE asset_id = a.id AND released_at IS NULL
            AND upper(period) > i.issued_at
        ) THEN RAISE EXCEPTION 'Есть действующая или будущая бронь'; END IF;
    ELSE
        IF (OLD.request_id, OLD.asset_id) <> (NEW.request_id, NEW.asset_id)
            OR OLD.returned_at IS NOT NULL THEN RAISE EXCEPTION
                'Нельзя менять состав или повторять возврат'; END IF;
        IF NEW.returned_at IS NULL THEN
            IF cp_actor() <> r.employee_id OR OLD.requested_at IS NOT NULL
                OR NEW.requested_at IS NULL
                THEN RAISE EXCEPTION
                    'Нельзя отправить такое уведомление о возврате'; END IF;
        ELSE
            IF NEW.accepted_by <> cp_actor() OR a.office_id <> cp_keeper_office()
               OR NEW.requested_at IS DISTINCT FROM OLD.requested_at
                   OR NEW.returned_at < i.issued_at
               THEN RAISE EXCEPTION 'Проверьте офис и данные возврата'; END IF;
        END IF;
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER loan_guard BEFORE INSERT OR UPDATE ON cp_loan
FOR EACH ROW EXECUTE FUNCTION cp_loan_guard();

CREATE FUNCTION cp_after_return() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    UPDATE cp_asset SET working = NEW.working WHERE id = NEW.asset_id;
    UPDATE cp_booking SET released_at = NEW.returned_at
    WHERE request_id = NEW.request_id AND asset_id = NEW.asset_id
        AND released_at IS NULL;
    RETURN NULL;
END $$;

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
    FOREACH t IN ARRAY ARRAY['cp_stock','cp_asset','cp_request','cp_decision',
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
