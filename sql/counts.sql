-- Проверяем объём данных перед фиксацией seed.sql.
DO $$
DECLARE
    users_count int := (SELECT count(*) FROM cp_employee);
    assets_count int := (SELECT count(*) FROM cp_asset);
    requests_count int := (SELECT count(*) FROM cp_request);
    issues_count int := (SELECT count(*) FROM cp_issue);
BEGIN
    RAISE NOTICE 'Сотрудников %, экземпляров %, запросов %, выдач %, сумма %',
        users_count, assets_count, requests_count, issues_count,
            requests_count + issues_count;
    IF users_count <> 101 OR assets_count <> 1000
        OR requests_count <> 5600 OR issues_count <> 5000 THEN
        RAISE EXCEPTION 'Объём тестовых данных не совпадает с заданным в seed.sql';
    END IF;
    IF EXISTS (
        SELECT FROM cp_request r
        JOIN cp_decision d ON d.request_id=r.id AND d.revision=r.revision
        LEFT JOIN cp_issue i ON i.request_id=r.id
        LEFT JOIN cp_receipt c ON c.request_id=r.id
        LEFT JOIN cp_loan l ON l.request_id=r.id
        WHERE r.created_at > d.decided_at OR d.decided_at > i.issued_at
           OR i.issued_at > c.received_at
           OR (l.requested_at IS NOT NULL AND (c.received_at IS NULL OR c.received_at > l.requested_at))
           OR (l.returned_at IS NOT NULL AND (l.requested_at IS NULL OR l.requested_at > l.returned_at))
    ) THEN
        RAISE EXCEPTION 'Проверьте последовательность событий в seed.sql';
    END IF;
END $$;
