-- При обновлении переносим старое право один раз. В пустой базе его задаёт accounts.sql.
DO $$
BEGIN
    IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid='cp_account'::regclass
                   AND attname='admin' AND NOT attisdropped) THEN
        ALTER TABLE cp_account ADD COLUMN admin boolean NOT NULL DEFAULT false;
        UPDATE cp_account SET admin=true
        WHERE enabled AND employee_id=(SELECT id FROM cp_employee WHERE login='admin');
    END IF;
END $$;

CREATE OR REPLACE FUNCTION cp_admin_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP <> 'DELETE' AND NEW.admin AND NOT NEW.enabled THEN
        RAISE EXCEPTION 'Сначала снимите права администратора';
    END IF;
    IF TG_OP = 'INSERT' THEN RETURN NEW; END IF;
    IF OLD.admin AND (TG_OP = 'DELETE' OR NOT NEW.admin) THEN
        -- Второй администратор должен остаться активным до конца транзакции.
        PERFORM 1 FROM cp_account WHERE admin AND enabled AND employee_id<>OLD.employee_id
            ORDER BY employee_id LIMIT 1 FOR UPDATE;
        IF NOT FOUND THEN RAISE EXCEPTION 'Сначала назначьте другого администратора'; END IF;
    END IF;
    IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
    RETURN NEW;
END $$;

DROP TRIGGER IF EXISTS admin_guard ON cp_account;
CREATE TRIGGER admin_guard BEFORE INSERT OR UPDATE OF admin, enabled OR DELETE ON cp_account
FOR EACH ROW EXECUTE FUNCTION cp_admin_guard();
