CREATE OR REPLACE FUNCTION cp_request_guard() RETURNS trigger LANGUAGE plpgsql AS $$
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
        IF cp_fix_action()='review' AND NEW.status='pending'
           AND OLD.status IN ('approved','waiting','rejected','cancelled') THEN
            UPDATE cp_booking SET released_at=clock_timestamp()
            WHERE request_id=OLD.id AND released_at IS NULL;
            NEW.revision := OLD.revision + 1;
            NEW.wait_reason := NULL;
            RETURN NEW;
        END IF;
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
               AND cp_fix_action() IS DISTINCT FROM (CASE WHEN edited THEN 'revise' ELSE 'cancel' END)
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
            IF NOT cp_stock_access(NULL) THEN RAISE EXCEPTION 'Нет доступа к складу'; END IF;
        ELSIF NEW.status = 'issued' AND OLD.status IN ('approved','waiting') THEN
            IF NOT EXISTS (SELECT FROM cp_issue WHERE request_id = OLD.id) THEN
                RAISE EXCEPTION 'Нет записи о выдаче';
            END IF;
        ELSE
            RAISE EXCEPTION 'Недопустимый переход между статусами';
        END IF;
    END IF;
    IF (TG_OP = 'INSERT' OR edited) AND upper(NEW.period) <= statement_timestamp() THEN
        RAISE EXCEPTION 'Срок уже прошёл';
    END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION cp_decision_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    r cp_request;
BEGIN
    SELECT * INTO STRICT r FROM cp_request WHERE id = NEW.request_id FOR UPDATE;
    IF r.status <> 'pending' OR r.revision <> NEW.revision THEN
        RAISE EXCEPTION 'Запрос уже рассмотрен или изменился';
    END IF;
    -- Только у директора нет руководителя. Свою заявку он согласует сам.
    IF NEW.manager_id <> cp_actor() OR NOT EXISTS (
        SELECT FROM cp_employee
        WHERE id = r.employee_id AND coalesce(manager_id, id) = NEW.manager_id
    ) THEN
        RAISE EXCEPTION 'Решение принимает руководитель сотрудника';
    END IF;
    UPDATE cp_request
    SET status = CASE WHEN NEW.approved THEN 'approved' ELSE 'rejected' END
    WHERE id = r.id;
    RETURN NULL;
END $$;
