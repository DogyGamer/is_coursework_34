\set ON_ERROR_STOP on
BEGIN;
\ir context.sql
-- Учебные записи из seed.sql. Начальный пароль office2026.
INSERT INTO cp_employee(login, full_name, office_id, manager_id)
SELECT 'admin', 'Администратор', o.id, o.manager_id FROM cp_office o
WHERE o.name='Санкт-Петербург'
ON CONFLICT (login) DO NOTHING;

INSERT INTO cp_account(employee_id,password_hash,admin)
SELECT id, '$2y$10$NUv9xkRzdp52ZYIuOV1an.Imwr1oLve0oOZmNAKHYfv0ah.Gipk1S',
       login='admin' AND NOT EXISTS (SELECT FROM cp_account WHERE admin)
FROM cp_employee
WHERE login IN ('director','lead','lead_msk','anna','spb','msk','ivan','admin') OR login ~ '^test[0-9]+$'
ON CONFLICT DO NOTHING;
SELECT cp_refresh_staff();
COMMIT;
