package ru.itmo.office.requests;

import java.time.LocalDate;
import java.time.ZoneId;
import java.util.Map;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.stereotype.Repository;
import ru.itmo.office.auth.Employee;

@Repository
public class DashboardRepository {
    private final NamedParameterJdbcTemplate db;

    public DashboardRepository(NamedParameterJdbcTemplate db) {
        this.db = db;
    }

    // Дату заявки и дату выдачи считаем отдельно. Например, в понедельник
    // могут выдать технику по заявке с прошлой недели.
    private static final String TEAM = """
        WITH team AS (
            SELECT r.employee_id, r.item_id, r.quantity, i.actual_quantity, r.status, r.expired, r.id, r.period,
                   (r.created_at AT TIME ZONE 'Europe/Moscow')::date AS submitted,
                   (i.issued_at AT TIME ZONE 'Europe/Moscow')::date AS issued,
                   extract(epoch FROM i.issued_at - r.created_at) / 3600 AS hours
            FROM %s r JOIN cp_employee e ON r.employee_id=e.id
            LEFT JOIN cp_issue_summary i ON i.request_id=r.id AND i.actual_quantity>0
            WHERE :director OR e.manager_id=:manager
        )
        """.formatted(RequestRepository.REQUESTS);

    public Map<String, Object> overview(Employee viewer, int days) {
        LocalDate today = LocalDate.now(ZoneId.of("Europe/Moscow"));
        var params = Map.of("director", viewer.director(), "manager", viewer.id(),
                "first", today.minusDays(days - 1), "today", today);

        // Незакрытые заявки показываем независимо от выбранного периода.
        var queue = db.queryForMap(TEAM + """
            SELECT count(*) FILTER (WHERE status='pending') AS pending,
                   count(*) FILTER (WHERE status='approved') AS approved,
                   count(*) FILTER (WHERE status='waiting') AS waiting,
                   count(*) FILTER (WHERE upper(period)<=now() AND EXISTS (
                       SELECT FROM cp_loan WHERE request_id=t.id AND returned_at IS NULL
                   )) AS overdue
            FROM team t WHERE NOT t.expired
            """, params);

        var activity = db.queryForList(TEAM + """
            , events AS (
                SELECT submitted AS day, 1 AS requests, 0 AS issues FROM team
                UNION ALL
                SELECT issued, 0, 1 FROM team WHERE issued IS NOT NULL
            )
            SELECT d::date::text AS day, coalesce(sum(requests),0) AS requests,
                   coalesce(sum(issues),0) AS issues
            FROM generate_series(:first::timestamp, :today::timestamp, interval '1 day') d
            LEFT JOIN events ON events.day=d::date
            GROUP BY d ORDER BY d
            """, params);

        var models = db.queryForList(TEAM + """
            SELECT m.id, m.model, count(*) AS requests, sum(t.quantity) AS units
            FROM team t JOIN cp_item m ON m.id=t.item_id
            WHERE t.submitted BETWEEN :first AND :today
            GROUP BY m.id ORDER BY requests DESC, units DESC, m.id LIMIT 5
            """, params);

        var employees = db.queryForList(TEAM + """
            SELECT e.id, e.full_name AS name, e.login, o.name AS office,
                   count(*) FILTER (WHERE t.submitted>=:first) AS requests,
                   count(*) FILTER (WHERE t.issued>=:first) AS issues,
                   coalesce(sum(t.actual_quantity) FILTER (WHERE t.issued>=:first),0) AS units,
                   round(avg(t.hours) FILTER (WHERE t.issued>=:first),1) AS hours
            FROM team t JOIN cp_employee e ON e.id=t.employee_id
            JOIN cp_office o ON o.id=e.office_id
            WHERE t.submitted BETWEEN :first AND :today OR t.issued BETWEEN :first AND :today
            GROUP BY e.id, o.id ORDER BY requests DESC, issues DESC, e.full_name
            """, params);
        return Map.of("queue", queue, "activity", activity, "models", models, "employees", employees);
    }
}
