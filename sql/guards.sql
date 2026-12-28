-- Склад доступен по назначению в офисе. Ручные исправления проводит администратор.
CREATE OR REPLACE FUNCTION cp_is_admin(p_employee int) RETURNS boolean LANGUAGE plpgsql STABLE AS $$
BEGIN
    -- В скриптах второго этапа таблицы учётных записей ещё нет.
    IF to_regclass('cp_account') IS NULL THEN RETURN false; END IF;
    RETURN EXISTS (SELECT FROM cp_account WHERE employee_id=p_employee AND enabled AND admin);
END $$;

CREATE OR REPLACE FUNCTION cp_fix_action() RETURNS text LANGUAGE plpgsql STABLE AS $$
DECLARE
    fix text := nullif(current_setting('cp.correction', true), '');
BEGIN
    IF fix IS NOT NULL AND cp_is_admin(cp_actor()) THEN
        RETURN fix;
    END IF;
    RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION cp_stock_access(p_office int, p_employee int DEFAULT cp_actor())
RETURNS boolean LANGUAGE plpgsql STABLE AS $$
DECLARE
    employee cp_employee;
BEGIN
    SELECT * INTO STRICT employee FROM cp_employee WHERE id=p_employee;
    IF employee.is_keeper AND (p_office IS NULL OR p_office=employee.office_id) THEN RETURN true; END IF;
    -- Во время начальной загрузки доступ есть только у ответственных.
    IF to_regclass('cp_account') IS NULL THEN RETURN false; END IF;
    IF cp_is_admin(employee.id) THEN RETURN true; END IF;
    RETURN EXISTS (SELECT FROM cp_office WHERE manager_id=employee.id
        AND (p_office IS NULL OR id=p_office));
END $$;

CREATE OR REPLACE FUNCTION cp_inventory_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    k text;
BEGIN
    IF NOT cp_stock_access(NEW.office_id) THEN
        RAISE EXCEPTION 'Нет доступа к складу этого офиса';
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
        IF NEW.id<>OLD.id OR (NEW.inventory_no<>OLD.inventory_no
            AND cp_fix_action() IS DISTINCT FROM 'renumber') THEN
            RAISE EXCEPTION 'Нельзя изменить номер экземпляра';
        END IF;
        IF EXISTS (SELECT FROM cp_loan
        WHERE asset_id = OLD.id AND returned_at IS NULL) THEN
            RAISE EXCEPTION 'Сначала нужно принять оборудование';
        END IF;
    END IF;
    RETURN NEW;
END $$;

\ir approval.sql

CREATE OR REPLACE FUNCTION cp_booking_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    r cp_request;
    a cp_asset;
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF OLD.released_at IS NOT NULL OR NEW.released_at IS NULL THEN
            RAISE EXCEPTION 'Снятую бронь нельзя восстановить';
        END IF;
        IF NOT EXISTS (SELECT FROM cp_request WHERE id=OLD.request_id AND employee_id=cp_actor())
           AND NOT EXISTS (SELECT FROM cp_asset x WHERE x.id=OLD.asset_id AND cp_stock_access(x.office_id))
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

-- Возвращённая техника не готова к выдаче до ремонта или доукомплектования.
CREATE OR REPLACE FUNCTION cp_after_return() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF cp_fix_action() IS DISTINCT FROM 'lost' THEN
        UPDATE cp_asset SET working=NEW.working AND NEW.complete,
            incomplete=NEW.working AND NOT NEW.complete WHERE id=NEW.asset_id;
    END IF;
    UPDATE cp_booking SET released_at=NEW.returned_at
    WHERE request_id=NEW.request_id AND asset_id=NEW.asset_id AND released_at IS NULL;
    RETURN NULL;
END $$;

CREATE OR REPLACE FUNCTION cp_loan_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    r cp_request;
    a cp_asset;
    i cp_issue;
    fix text := cp_fix_action();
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
            THEN RAISE EXCEPTION 'Нельзя менять состав выдачи'; END IF;
        IF fix IN ('reopen','undo_loss') AND OLD.returned_at IS NOT NULL AND NEW.returned_at IS NULL THEN
            RETURN NEW;
        END IF;
        IF OLD.returned_at IS NOT NULL THEN
            RAISE EXCEPTION 'Нельзя повторять возврат';
        END IF;
        IF fix='withdraw' AND NEW.requested_at IS NULL AND NEW.returned_at IS NULL THEN
            RETURN NEW;
        END IF;
        IF fix IN ('return','void','lost') AND NEW.returned_at IS NOT NULL
           AND NEW.accepted_by=cp_actor() THEN
            NEW.closure := fix;
            RETURN NEW;
        END IF;
        IF NOT EXISTS (SELECT FROM cp_receipt WHERE request_id = r.id) THEN
            IF to_regclass('cp_receipt_state') IS NULL THEN
                RAISE EXCEPTION 'Сотрудник ещё не подтвердил получение и не сообщил о проблеме';
            END IF;
            IF NOT EXISTS (SELECT FROM cp_receipt_state WHERE request_id=r.id AND verified) THEN
                RAISE EXCEPTION 'Сотрудник ещё не подтвердил получение и не сообщил о проблеме';
            END IF;
        END IF;
        IF NEW.returned_at IS NULL THEN
            IF cp_actor() <> r.employee_id OR OLD.requested_at IS NOT NULL
                OR NEW.requested_at IS NULL
                THEN RAISE EXCEPTION
                    'Нельзя отправить такое уведомление о возврате'; END IF;
        ELSE
            IF OLD.requested_at IS NULL THEN
                RAISE EXCEPTION 'Сотрудник ещё не запросил возврат этого экземпляра';
            END IF;
            IF NEW.accepted_by <> cp_actor() OR a.office_id <> cp_keeper_office()
               OR NEW.requested_at IS DISTINCT FROM OLD.requested_at
                   OR NEW.returned_at < i.issued_at
               THEN RAISE EXCEPTION 'Проверьте офис и данные возврата'; END IF;
        END IF;
    END IF;
    RETURN NEW;
END $$;
