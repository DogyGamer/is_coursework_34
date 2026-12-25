\set ON_ERROR_STOP on
BEGIN;
\ir context.sql
\ir tables.sql
\ir triggers.sql
\ir operations.sql
COMMIT;
