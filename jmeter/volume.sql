\set ON_ERROR_STOP on
BEGIN;
\ir ../sql/context.sql
SELECT (SELECT count(*) FROM cp_employee) AS employees,
       (SELECT count(*) FROM cp_account) AS accounts,
       (SELECT count(*) FROM cp_asset) AS assets,
       (SELECT count(*) FROM cp_request) AS requests,
       (SELECT count(*) FROM cp_issue) AS issues \gset
\echo Сотрудников :employees, учётных записей :accounts, экземпляров :assets, запросов :requests, выдач :issues
SELECT :employees >= 100 AND :accounts >= 100 AND :assets >= 1000
       AND :requests + :issues >= 10000 AS enough \gset
\if :enough
  \echo Требование 62 по объёму данных выполнено
\else
  DO $$ BEGIN RAISE EXCEPTION 'Недостаточно данных для нагрузочного теста'; END $$;
\endif
COMMIT;
