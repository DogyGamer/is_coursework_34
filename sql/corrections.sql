-- История исправлений дополняет первичные документы. Акт и решение сохраняются.
CREATE TABLE IF NOT EXISTS cp_correction (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_id int NOT NULL REFERENCES cp_request,
    asset_id int REFERENCES cp_asset,
    action text NOT NULL,
    note text NOT NULL CHECK (btrim(note)<>''),
    happened_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS cp_correction_request ON cp_correction(request_id,action);
CREATE OR REPLACE TRIGGER write_log AFTER INSERT ON cp_correction
FOR EACH ROW EXECUTE FUNCTION cp_audit();
CREATE OR REPLACE TRIGGER keep_correction BEFORE UPDATE OR DELETE ON cp_correction
FOR EACH ROW EXECUTE FUNCTION cp_protect();

-- returned_at закрывает закрепление. Причина закрытия отделяет утрату и
-- ошибочную выдачу от обычного возврата. Старые возвраты сохраняются как есть.
ALTER TABLE cp_loan ADD COLUMN IF NOT EXISTS closure text
    CHECK (closure IS NULL OR (closure IN ('return','void','lost') AND returned_at IS NOT NULL));

-- В журнале показываем одно исправление с пояснением вместо технического
-- обновления строки займа. Полные снимки до и после остаются в cp_log.
CREATE OR REPLACE VIEW cp_visible_activity AS
SELECT * FROM cp_activity
WHERE relation_name<>'cp_loan' OR action='INSERT' OR (
    after_row->>'closure' IS NULL AND before_row->>'returned_at' IS NULL
    AND (after_row->>'requested_at' IS NOT NULL OR after_row->>'returned_at' IS NOT NULL)
);

-- Сверка по акту не создаёт ответ от лица сотрудника.
CREATE OR REPLACE VIEW cp_receipt_state AS
SELECT c.request_id, c.received_at, c.problem, c.ticket, false AS verified,
       c.problem IS NOT NULL AND coalesce((SELECT x.action FROM cp_correction x
           WHERE x.request_id=c.request_id AND x.action IN ('resolve','reconsider')
             AND x.happened_at>=c.received_at ORDER BY x.id DESC LIMIT 1)='resolve',false) AS resolved
FROM cp_receipt c
UNION ALL
SELECT v.request_id, v.happened_at, NULL, NULL, true, false FROM (
    SELECT DISTINCT ON (request_id) * FROM cp_correction
    WHERE action IN ('verify','undo_verify') ORDER BY request_id,id DESC
) v WHERE v.action='verify' AND NOT EXISTS (SELECT FROM cp_receipt c WHERE c.request_id=v.request_id);

CREATE OR REPLACE VIEW cp_issue_summary AS
SELECT i.*,
       CASE WHEN (SELECT action FROM cp_correction WHERE request_id=i.request_id
                       AND action IN ('restock','undo_restock') ORDER BY id DESC LIMIT 1)='restock'
            THEN 0 ELSE r.quantity - (SELECT count(*)::int FROM cp_loan
                                     WHERE request_id=i.request_id AND closure='void') END AS actual_quantity,
       EXISTS (SELECT FROM cp_loan WHERE request_id=i.request_id AND closure='lost') AS lost
FROM cp_issue i JOIN cp_request r ON r.id=i.request_id;

-- Нельзя откатить приёмку поверх новой выдачи, ремонта или конфликтующей брони.
CREATE OR REPLACE PROCEDURE cp_reopen_loan(p_req int,p_asset int) LANGUAGE plpgsql AS $$
DECLARE
    r cp_request;
    a cp_asset;
    last_return bigint;
BEGIN
    IF coalesce(cp_fix_action(),'') NOT IN ('reopen','undo_loss') THEN RAISE EXCEPTION 'Нет доступа к исправлению'; END IF;
    SELECT * INTO STRICT r FROM cp_request WHERE id=p_req FOR UPDATE;
    SELECT * INTO STRICT a FROM cp_asset WHERE id=p_asset FOR UPDATE;
    IF cp_fix_action()='undo_loss' THEN
        IF a.archived_at IS NULL OR NOT EXISTS (
            SELECT FROM cp_loan WHERE request_id=p_req AND asset_id=p_asset AND closure='lost'
        ) THEN RAISE EXCEPTION 'Списание уже отменено или экземпляр восстановлен со склада'; END IF;
        SELECT max(id) INTO last_return FROM cp_activity WHERE request_id=p_req
            AND relation_name='cp_correction' AND after_row->>'action'='lost' AND (after_row->>'asset_id')::int=p_asset;
    ELSE
        IF a.archived_at IS NOT NULL THEN RAISE EXCEPTION 'Экземпляр в архиве'; END IF;
        IF NOT EXISTS (SELECT FROM cp_loan WHERE request_id=p_req AND asset_id=p_asset
                       AND returned_at IS NOT NULL AND closure IS DISTINCT FROM 'lost') THEN
            RAISE EXCEPTION 'Нет завершённой приёмки этого экземпляра';
        END IF;
        SELECT max(id) INTO last_return FROM cp_activity
        WHERE request_id=p_req AND relation_name='cp_loan' AND (after_row->>'asset_id')::int=p_asset
          AND after_row->>'returned_at' IS NOT NULL;
    END IF;
    IF last_return IS NULL OR EXISTS (
        SELECT FROM cp_log WHERE id>last_return AND (
            (relation_name='cp_asset' AND (after_row->>'id')::int=p_asset) OR
            (relation_name='cp_loan' AND (after_row->>'asset_id')::int=p_asset))
    ) OR EXISTS (SELECT FROM cp_loan WHERE asset_id=p_asset AND returned_at IS NULL) THEN
        RAISE EXCEPTION 'После приёмки экземпляр снова выдавали или меняли его состояние. Проверьте историю склада';
    END IF;
    IF EXISTS (SELECT FROM cp_booking_state WHERE asset_id=p_asset AND state='reserved'
               AND (r.period IS NULL OR upper(r.period)<=statement_timestamp() OR period && r.period)) THEN
        RAISE EXCEPTION 'Есть пересекающаяся бронь. Сначала замените экземпляр или снимите бронь';
    END IF;
    -- К выдаче допускался только исправный экземпляр. Занятость снова задаёт открытый заём.
    UPDATE cp_asset SET working=true, archived_at=NULL, archive_reason=NULL WHERE id=p_asset AND NOT working;
    UPDATE cp_loan SET returned_at=NULL, requested_at=NULL, accepted_by=NULL, complete=NULL,
        working=NULL, note=NULL, closure=NULL WHERE request_id=p_req AND asset_id=p_asset;
END $$;

CREATE OR REPLACE PROCEDURE cp_revise(p_req int,p_rev int,p_item int,p_quantity int,
    p_reason text,p_period tstzrange,p_note text)
LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config('cp.correction','revise',true);
    IF cp_fix_action() IS DISTINCT FROM 'revise' THEN RAISE EXCEPTION 'Нет доступа к исправлению'; END IF;
    IF coalesce(btrim(p_note),'')='' OR length(p_note)>500 THEN RAISE EXCEPTION 'Укажите причину исправления'; END IF;
    IF NOT EXISTS (
        SELECT FROM cp_request r JOIN cp_account c ON c.employee_id=r.employee_id
        WHERE r.id=p_req AND c.enabled AND r.status NOT IN ('issued','cancelled')
          AND (r.item_id,r.quantity,r.reason,r.period) IS DISTINCT FROM (p_item,p_quantity,p_reason,p_period)
    ) THEN RAISE EXCEPTION 'Нет изменений или заявка уже недоступна для правки'; END IF;
    CALL cp_edit(p_req,p_rev,p_item,p_quantity,p_reason,p_period);
    INSERT INTO cp_correction(request_id,action,note) VALUES(p_req,'revise','Изменены данные заявки · ' || p_note);
    PERFORM set_config('cp.correction','',true);
END $$;

CREATE OR REPLACE PROCEDURE cp_correct(p_req int, p_action text, p_asset int, p_reason text,
    p_checked boolean, p_complete boolean, p_working boolean)
LANGUAGE plpgsql AS $$
DECLARE
    r cp_request;
    a cp_asset;
    title text;
    office int;
    last_asset boolean;
BEGIN
    IF NOT cp_is_admin(cp_actor()) THEN
        RAISE EXCEPTION 'Исправлять операции может только администратор';
    END IF;
    IF coalesce(btrim(p_reason),'')='' OR length(p_reason)>500 THEN
        RAISE EXCEPTION 'Укажите причину исправления до 500 символов';
    END IF;
    IF (p_asset IS NOT NULL) <> (p_action IN ('release','withdraw','return','void','lost','reopen','undo_loss')) THEN
        RAISE EXCEPTION 'Проверьте выбранный экземпляр';
    END IF;
    SELECT * INTO STRICT r FROM cp_request WHERE id=p_req FOR UPDATE;
    PERFORM set_config('cp.correction',p_action,true);

    CASE p_action
    WHEN 'cancel' THEN
        IF r.status IN ('issued','cancelled') THEN RAISE EXCEPTION 'Заявка уже закрыта'; END IF;
        CALL cp_cancel(p_req);
        title := 'Заявка отменена';
    WHEN 'review' THEN
        IF r.status NOT IN ('approved','waiting','rejected','cancelled')
           OR upper(r.period)<=statement_timestamp() THEN
            RAISE EXCEPTION 'Заявку нельзя повторно отправить на согласование';
        END IF;
        IF EXISTS (SELECT FROM cp_models WHERE id=r.item_id AND retired) THEN
            RAISE EXCEPTION 'Сначала восстановите модель на складе';
        END IF;
        IF NOT EXISTS (SELECT FROM cp_account WHERE employee_id=r.employee_id AND enabled) THEN
            RAISE EXCEPTION 'Сотрудник заблокирован. Сначала восстановите доступ';
        END IF;
        UPDATE cp_request SET status='pending' WHERE id=p_req;
        title := 'Заявка передана на повторное согласование';
    WHEN 'release' THEN
        UPDATE cp_booking SET released_at=clock_timestamp()
        WHERE request_id=p_req AND asset_id=p_asset AND released_at IS NULL
          AND r.status IN ('approved','waiting') AND upper(period)>statement_timestamp();
        IF NOT FOUND THEN RAISE EXCEPTION 'Действующей брони уже нет'; END IF;
        title := 'Бронь снята';
    WHEN 'withdraw' THEN
        UPDATE cp_loan SET requested_at=NULL WHERE request_id=p_req AND asset_id=p_asset
            AND requested_at IS NOT NULL AND returned_at IS NULL;
        IF NOT FOUND THEN RAISE EXCEPTION 'Нет открытого запроса на возврат'; END IF;
        title := 'Запрос на возврат отозван';
    WHEN 'return','void','lost' THEN
        IF p_action='lost' THEN
            -- Тот же порядок блокировок, что при обычном списании.
            PERFORM 1 FROM cp_item WHERE id=r.item_id FOR NO KEY UPDATE;
            PERFORM 1 FROM cp_request WHERE item_id=r.item_id AND status IN ('approved','waiting')
            ORDER BY id FOR UPDATE;
        END IF;
        SELECT x.* INTO a FROM cp_asset x JOIN cp_loan l ON l.asset_id=x.id
        WHERE l.request_id=p_req AND x.id=p_asset AND l.returned_at IS NULL FOR UPDATE OF x;
        IF NOT FOUND THEN RAISE EXCEPTION 'Этот экземпляр не числится за сотрудником'; END IF;
        IF p_action='lost' THEN
            title := 'Экземпляр списан как утраченный';
            CALL cp_accept(p_req,a.inventory_no,false,false,p_reason);
            SELECT NOT EXISTS (SELECT FROM cp_asset WHERE item_id=a.item_id AND id<>a.id
                              AND archived_at IS NULL) INTO last_asset;
            SELECT version INTO a.version FROM cp_asset WHERE id=a.id;
            CALL cp_archive(a.office_id,a.id,a.version,
                cp_reservations(a.id),last_asset,'Утрата. ' || p_reason);
        ELSE
            IF p_checked IS NOT TRUE OR p_complete IS NULL OR p_working IS NULL THEN
                RAISE EXCEPTION 'Сверьте номер, комплектность и исправность';
            END IF;
            CALL cp_accept(p_req,a.inventory_no,p_complete,p_working,p_reason);
            title := CASE WHEN p_action='void' THEN 'Выдача экземпляра аннулирована'
                          ELSE 'Возврат оформлен вручную' END;
        END IF;
    WHEN 'reopen','undo_loss' THEN
        IF p_action='undo_loss' THEN
            PERFORM 1 FROM cp_item WHERE id=r.item_id FOR NO KEY UPDATE;
        END IF;
        CALL cp_reopen_loan(p_req,p_asset);
        title := 'Закрепление за сотрудником восстановлено';
    WHEN 'restock' THEN
        SELECT office_id INTO office FROM cp_issue_summary WHERE request_id=p_req
            AND act_path IS NULL AND actual_quantity>0;
        IF NOT FOUND THEN RAISE EXCEPTION 'Нет действующей выдачи устройств'; END IF;
        UPDATE cp_stock SET quantity=quantity+r.quantity WHERE office_id=office AND item_id=r.item_id
            AND quantity<=2147483647-r.quantity;
        IF NOT FOUND THEN RAISE EXCEPTION 'Проверьте остаток устройств на складе'; END IF;
        title := 'Выдача аннулирована. На склад возвращено ' || r.quantity || ' шт.';
    WHEN 'undo_restock' THEN
        SELECT office_id INTO office FROM cp_issue_summary WHERE request_id=p_req
            AND act_path IS NULL AND actual_quantity=0;
        IF NOT FOUND THEN RAISE EXCEPTION 'Возврат партии уже отменён'; END IF;
        UPDATE cp_stock SET quantity=quantity-r.quantity
        WHERE office_id=office AND item_id=r.item_id AND quantity>=r.quantity;
        IF NOT FOUND THEN RAISE EXCEPTION 'Недостаточно устройств для восстановления выдачи'; END IF;
        title := 'Выдача устройств восстановлена';
    WHEN 'verify','undo_verify' THEN
        IF NOT EXISTS (SELECT FROM cp_issue_summary i WHERE i.request_id=p_req AND i.actual_quantity>0
                AND (i.act_path IS NULL OR EXISTS (SELECT FROM cp_loan WHERE request_id=p_req AND returned_at IS NULL)))
        THEN RAISE EXCEPTION 'Нет открытой выдачи'; END IF;
        IF p_action='verify' THEN
            IF EXISTS (SELECT FROM cp_receipt_state WHERE request_id=p_req) THEN
                RAISE EXCEPTION 'Получение уже отмечено';
            END IF;
            title := 'Передача подтверждена администратором';
        ELSE
            IF NOT EXISTS (SELECT FROM cp_receipt_state WHERE request_id=p_req AND verified) THEN
                RAISE EXCEPTION 'Нет ручного подтверждения передачи';
            END IF;
            IF EXISTS (SELECT FROM cp_loan WHERE request_id=p_req AND returned_at IS NULL AND requested_at IS NOT NULL)
            THEN RAISE EXCEPTION 'Сначала отзовите запросы на возврат'; END IF;
            title := 'Ручное подтверждение отменено';
        END IF;
    WHEN 'reconsider' THEN
        IF NOT EXISTS (SELECT FROM cp_receipt WHERE request_id=p_req AND problem IS NOT NULL) THEN
            RAISE EXCEPTION 'Нет сообщения о проблеме';
        END IF;
        title := 'Спор открыт повторно';
    WHEN 'resolve' THEN
        title := CASE WHEN EXISTS (SELECT FROM cp_receipt WHERE request_id=p_req AND problem IS NOT NULL)
                      THEN 'Проблема разобрана' ELSE 'Комментарий администратора' END;
    ELSE
        RAISE EXCEPTION 'Выберите действие для исправления';
    END CASE;

    INSERT INTO cp_correction(request_id,asset_id,action,note)
    VALUES(p_req,p_asset,p_action,title || ' · ' || p_reason);
    PERFORM set_config('cp.correction','',true);
END $$;
