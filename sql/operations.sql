-- Для всех операций записи сотрудника задаёт сервер в рамках транзакции.
CREATE OR REPLACE FUNCTION cp_submit(p_item int, p_qty int, p_reason text,
    p_period tstzrange DEFAULT NULL)
RETURNS int LANGUAGE plpgsql AS $$
DECLARE result int;
BEGIN
    INSERT INTO cp_request(employee_id, item_id, quantity, reason, period)
    VALUES (cp_actor(), p_item, p_qty, p_reason, p_period) RETURNING id INTO result;
    RETURN result;
END $$;

CREATE OR REPLACE PROCEDURE cp_edit(p_req int, p_rev int, p_item int, p_qty int, p_reason text,
                         p_period tstzrange DEFAULT NULL)
LANGUAGE plpgsql AS $$
BEGIN
    UPDATE cp_request SET item_id = p_item, quantity = p_qty,
        reason = p_reason, period = p_period
    WHERE id = p_req AND revision = p_rev
        AND (employee_id = cp_actor() OR cp_fix_action()='revise');
    IF NOT FOUND THEN RAISE EXCEPTION 'Запрос не найден или уже изменился'; END IF;
END $$;

CREATE OR REPLACE PROCEDURE cp_cancel(p_req int) LANGUAGE plpgsql AS $$
BEGIN
    UPDATE cp_request SET status = 'cancelled'
    WHERE id = p_req AND (employee_id = cp_actor() OR cp_fix_action()='cancel');
    IF NOT FOUND THEN RAISE EXCEPTION 'Нет такого запроса у сотрудника'; END IF;
END $$;

CREATE OR REPLACE PROCEDURE cp_decide(p_req int, p_rev int, p_approved boolean,
    p_comment text DEFAULT NULL)
LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO cp_decision(request_id, revision, manager_id, approved, comment)
    VALUES (p_req, p_rev, cp_actor(), p_approved, p_comment);
END $$;

CREATE OR REPLACE PROCEDURE cp_wait(p_req int, p_reason text) LANGUAGE plpgsql AS $$
BEGIN
    UPDATE cp_request SET status = 'waiting', wait_reason = p_reason
    WHERE id = p_req;
    IF NOT FOUND THEN RAISE EXCEPTION 'Запрос не найден'; END IF;
END $$;

-- При замене снимаем старую бронь. При ошибке откатятся обе операции.
CREATE OR REPLACE PROCEDURE cp_book(p_req int, p_asset int, p_replace int DEFAULT NULL)
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM 1 FROM cp_request WHERE id = p_req
        AND status IN ('approved','waiting') FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Запрос не согласован или закрыт'; END IF;
    IF p_replace IS NOT NULL THEN
        UPDATE cp_booking b SET released_at = clock_timestamp()
        FROM cp_asset a WHERE b.request_id = p_req AND b.asset_id = p_replace
          AND b.released_at IS NULL AND a.id = b.asset_id
              AND a.office_id = cp_keeper_office();
        IF NOT FOUND
            THEN RAISE EXCEPTION 'Нет заменяемой брони в этом офисе'; END IF;
    END IF;
    INSERT INTO cp_booking(request_id, asset_id) VALUES (p_req, p_asset);
END $$;

CREATE OR REPLACE PROCEDURE cp_give(p_req int, p_act text DEFAULT NULL,
    p_assets int[] DEFAULT '{}')
LANGUAGE plpgsql AS $$
DECLARE r cp_request;
BEGIN
    SELECT * INTO STRICT r FROM cp_request WHERE id = p_req FOR UPDATE;
    IF (SELECT kind FROM cp_item WHERE id = r.item_id) = 'equipment' THEN
        IF cardinality(p_assets) IS DISTINCT FROM r.quantity THEN
            RAISE EXCEPTION 'Количество экземпляров не совпадает с запросом';
        END IF;
        -- Для нескольких экземпляров порядок захвата одинаков у всех выдач.
        PERFORM 1 FROM cp_asset WHERE id = ANY(p_assets) ORDER BY id FOR UPDATE;
    ELSIF cardinality(p_assets) IS DISTINCT FROM 0 THEN
        RAISE EXCEPTION 'Для устройства не указывают инвентарные номера';
    END IF;
    INSERT INTO cp_issue(request_id, office_id, keeper_id, act_path)
    VALUES (p_req, cp_keeper_office(), cp_actor(), p_act);
    INSERT INTO cp_loan(request_id, asset_id) SELECT p_req, unnest(p_assets);
END $$;

-- Нет строки — нет ответа. Строка без описания проблемы означает «Получил».
CREATE OR REPLACE PROCEDURE cp_confirm(p_req int, p_problem text DEFAULT NULL,
    p_ticket text DEFAULT NULL)
LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO cp_receipt(request_id, problem, ticket)
    VALUES (p_req, p_problem, p_ticket);
END $$;

CREATE OR REPLACE PROCEDURE cp_notify_return(p_req int, p_asset int) LANGUAGE plpgsql AS $$
BEGIN
    UPDATE cp_loan SET requested_at = clock_timestamp()
    WHERE request_id = p_req AND asset_id = p_asset;
    IF NOT FOUND THEN RAISE EXCEPTION 'В выдаче нет такого экземпляра'; END IF;
END $$;

CREATE OR REPLACE PROCEDURE cp_accept(p_req int, p_no text, p_complete boolean,
    p_working boolean,
                           p_note text DEFAULT NULL)
LANGUAGE plpgsql AS $$
BEGIN
    UPDATE cp_loan l SET returned_at = clock_timestamp(), accepted_by = cp_actor(),
           complete = p_complete, working = p_working, note = p_note
    FROM cp_asset a WHERE l.request_id = p_req AND l.asset_id = a.id
        AND a.inventory_no = p_no;
    IF NOT FOUND THEN RAISE EXCEPTION 'Номер не совпадает с актом'; END IF;
END $$;

-- При подборе учитываем плановый срок возврата и просрочку.
CREATE OR REPLACE FUNCTION cp_available(p_item int, p_period tstzrange)
RETURNS SETOF cp_asset LANGUAGE sql STABLE AS $$
    SELECT a.* FROM cp_asset a
    WHERE a.working AND a.item_id = p_item
        AND upper(p_period) > statement_timestamp()
    AND NOT EXISTS (
        SELECT FROM cp_booking b WHERE b.asset_id = a.id AND b.released_at IS NULL
          AND upper(b.period) > statement_timestamp() AND b.period && p_period
    )
    AND NOT EXISTS (
        SELECT FROM cp_loan l JOIN cp_request r ON r.id = l.request_id
        WHERE l.asset_id = a.id AND l.returned_at IS NULL
          AND (r.period IS NULL OR upper(r.period) <= statement_timestamp()
              OR r.period && p_period)
    )
    ORDER BY a.office_id, a.id
$$;
