\set ON_ERROR_STOP on
BEGIN;
\ir context.sql
-- Учебные записи из seed.sql. Начальный пароль office2026.
INSERT INTO cp_account(employee_id,password_hash)
SELECT id, '$2y$10$NUv9xkRzdp52ZYIuOV1an.Imwr1oLve0oOZmNAKHYfv0ah.Gipk1S'
FROM cp_employee
WHERE login IN ('director','lead','anna','spb','msk','ivan') OR login ~ '^test[0-9]+$'
ON CONFLICT DO NOTHING;
COMMIT;
