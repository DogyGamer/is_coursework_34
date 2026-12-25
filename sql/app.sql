\set ON_ERROR_STOP on
BEGIN;
\ir context.sql
-- Дополнение к этапу 2. Повторный запуск оставляет историю и пароли на месте.
CREATE TABLE IF NOT EXISTS cp_account (
    employee_id int PRIMARY KEY REFERENCES cp_employee,
    password_hash text NOT NULL
);

-- Тот же ключ формы после обрыва связи возвращает номер созданного запроса.
CREATE TABLE IF NOT EXISTS cp_submission (
    employee_id int REFERENCES cp_employee,
    token uuid NOT NULL,
    request_id int UNIQUE REFERENCES cp_request,
    PRIMARY KEY (employee_id, token)
);

-- Для cp_request номер лежит в id, для дочерних записей в request_id.
CREATE OR REPLACE VIEW cp_activity AS
SELECT id, actor_id, happened_at, relation_name, action, before_row, after_row,
    (CASE WHEN relation_name = 'cp_request' THEN after_row->>'id'
          ELSE after_row->>'request_id' END)::int AS request_id
FROM cp_log;

CREATE INDEX IF NOT EXISTS cp_activity_idx ON cp_log
    (((CASE WHEN relation_name = 'cp_request' THEN after_row->>'id'
            ELSE after_row->>'request_id' END)::int), id DESC);

CREATE INDEX IF NOT EXISTS cp_inventory_idx ON cp_log
    (relation_name, (after_row->>'office_id'), (after_row->>'item_id'), id DESC);
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_trigger
        WHERE tgrelid='cp_item'::regclass AND tgname='write_log') THEN
        CREATE TRIGGER write_log AFTER INSERT ON cp_item
        FOR EACH ROW EXECUTE FUNCTION cp_audit();
    END IF;
END $$;
COMMIT;
