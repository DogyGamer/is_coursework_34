-- По умолчанию работаем в схеме с именем пользователя psql.
\if :{?schema}
\else
  \set schema :USER
\endif
SET LOCAL search_path TO :"schema";
DO $$
BEGIN
    IF current_schema IS NULL
        OR current_schema IN ('pg_catalog', 'public', 'information_schema')
       OR NOT has_schema_privilege(current_schema, 'CREATE') THEN
        RAISE EXCEPTION 'Укажите свою существующую схему через -v schema=имя';
    END IF;
END $$;
