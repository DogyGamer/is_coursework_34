-- Офис задаёт руководителя и сотрудников, которым разрешена выдача.
ALTER TABLE cp_office
    ADD COLUMN IF NOT EXISTS manager_id int REFERENCES cp_employee,
    ADD COLUMN IF NOT EXISTS keeper_id int REFERENCES cp_employee,
    ADD COLUMN IF NOT EXISTS deputy_id int REFERENCES cp_employee,
    ADD COLUMN IF NOT EXISTS version int NOT NULL DEFAULT 1;
ALTER TABLE cp_account ADD COLUMN IF NOT EXISTS session_version int NOT NULL DEFAULT 1;

-- В кластере с локалью C lower() не меняет регистр кириллицы.
CREATE OR REPLACE FUNCTION cp_key(value text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT translate(lower(btrim(value)),
        'АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ', 'абвгдеёжзийклмнопрстуфхцчшщъыьэюя')
$$;
CREATE UNIQUE INDEX IF NOT EXISTS cp_office_name ON cp_office (cp_key(name));

-- При переходе со старой схемы сохраняем основного ответственного.
-- Руководителем становится тот, кому подчиняется большинство сотрудников офиса.
UPDATE cp_office o
SET manager_id=coalesce(
        (SELECT e.manager_id FROM cp_employee e
         WHERE e.office_id=o.id AND e.manager_id IS NOT NULL
         GROUP BY e.manager_id ORDER BY count(*) DESC, e.manager_id LIMIT 1),
        (SELECT id FROM cp_employee WHERE manager_id IS NULL)),
    keeper_id=coalesce(o.keeper_id,
        (SELECT min(id) FROM cp_employee WHERE office_id=o.id AND is_keeper)),
    deputy_id=(SELECT id FROM cp_employee WHERE office_id=o.id AND is_keeper ORDER BY id OFFSET 1 LIMIT 1)
WHERE o.manager_id IS NULL;
ALTER TABLE cp_office ALTER COLUMN manager_id SET NOT NULL;
ALTER TABLE cp_employee DROP COLUMN IF EXISTS department_id;
DROP TABLE IF EXISTS cp_department;

-- cp_decide и cp_keeper_office работают с полями сотрудника из исходной схемы.
-- Пересчитываем их в той же транзакции, что и назначение или перевод.
CREATE OR REPLACE FUNCTION cp_refresh_staff() RETURNS void LANGUAGE plpgsql AS $$
DECLARE
    director int;
BEGIN
    SELECT id INTO STRICT director FROM cp_employee WHERE manager_id IS NULL;

    IF EXISTS (
        SELECT FROM cp_office o LEFT JOIN cp_account a ON a.employee_id=o.manager_id
        WHERE a.enabled IS NOT TRUE
    ) THEN RAISE EXCEPTION 'Выберите действующего руководителя'; END IF;

    IF EXISTS (
        SELECT FROM cp_office o WHERE o.keeper_id IS NULL OR o.keeper_id=o.deputy_id
            OR o.manager_id IN (o.keeper_id,o.deputy_id)
    ) THEN RAISE EXCEPTION 'Для каждой роли офиса нужен отдельный сотрудник'; END IF;

    IF EXISTS (
        SELECT FROM cp_office o JOIN cp_employee k ON k.id IN (o.keeper_id,o.deputy_id)
        LEFT JOIN cp_account a ON a.employee_id=k.id
        WHERE k.office_id<>o.id OR a.enabled IS NOT TRUE OR k.id=director
    ) THEN RAISE EXCEPTION 'Сначала замените ответственного или заместителя в прежнем офисе'; END IF;

    WITH staff AS (
        SELECT e.id,
            CASE WHEN e.id=director THEN NULL
                 WHEN EXISTS (SELECT FROM cp_office WHERE manager_id=e.id) THEN director
                 ELSE o.manager_id END AS manager_id,
            (e.id=o.keeper_id OR e.id IS NOT DISTINCT FROM o.deputy_id) AS keeper
        FROM cp_employee e JOIN cp_office o ON o.id=e.office_id
    ), changed AS (
        UPDATE cp_employee e SET manager_id=s.manager_id, is_keeper=s.keeper
        FROM staff s WHERE s.id=e.id AND (e.manager_id,e.is_keeper)
            IS DISTINCT FROM (s.manager_id,s.keeper)
        RETURNING e.id
    )
    UPDATE cp_account SET version=version+1 WHERE employee_id IN (SELECT id FROM changed);
END $$;
