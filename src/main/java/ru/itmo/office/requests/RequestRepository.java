package ru.itmo.office.requests;

import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import ru.itmo.office.auth.Employee;
import ru.itmo.office.common.Problem;

@Repository
public class RequestRepository {
    private final JdbcTemplate db;
    // В кластере с локалью C функция lower меняет регистр только для латиницы.
    private static final String UPPER_RU = "АБВГДЕЁЖЗИЙКЛМНОПРСТУФХЦЧШЩЪЫЬЭЮЯ";
    private static final String LOWER_RU = UPPER_RU.toLowerCase(Locale.ROOT);

    public RequestRepository(JdbcTemplate db) {
        this.db = db;
    }

    // Срок может закончиться без записи в БД. Статус и история при этом сохраняются.
    private static final String REQUESTS_AT = """
        (SELECT q.*, q.period IS NULL OR q.period @> %1$s AS in_period,
                q.status IN ('pending','approved','waiting') AND q.period IS NOT NULL
                    AND upper(q.period) <= %1$s AS expired
         FROM cp_request q)
        """;

    // Подсчёт строк и чтение страницы используют один момент времени.
    static final String REQUESTS = REQUESTS_AT.formatted("now()");
    private static final String FROM = """
        FROM %s r
        JOIN cp_employee e ON e.id = r.employee_id
        JOIN cp_item m ON m.id = r.item_id JOIN cp_office o ON o.id = e.office_id
        LEFT JOIN cp_issue i ON i.request_id = r.id
        LEFT JOIN cp_office src ON src.id = i.office_id
        LEFT JOIN cp_receipt c ON c.request_id = r.id
        """;

    // Представление пересчитывает срок на каждом SELECT. Берём обе стадии
    // незакрытой брони и проверяем срок по тому же времени, что и у заявки.
    private static final String RESERVED = """
        NOT r.expired AND EXISTS (
            SELECT FROM cp_booking_state b
            WHERE b.request_id=r.id AND b.state IN ('reserved','expired'))
        """;

    private static final String FIELDS = """
        SELECT r.id, r.employee_id, e.full_name AS employee, o.name AS office, r.item_id,
               m.model, m.kind, r.quantity, r.reason, r.revision, r.status, r.wait_reason,
               r.expired, r.in_period,
               r.created_at, lower(r.period) AS starts, upper(r.period) AS ends,
               i.issued_at, src.name AS source, c.received_at, c.problem IS NOT NULL AS problem_reported,
               EXISTS (SELECT FROM cp_loan l WHERE l.request_id=r.id AND l.returned_at IS NULL
                       AND l.requested_at IS NOT NULL) AS returning,
               EXISTS (SELECT FROM cp_loan l WHERE l.request_id=r.id AND l.returned_at IS NULL) AS on_loan,
               (%s) AS reserved
        """.formatted(RESERVED);

    private static final String VISIBLE_TO_KEEPER = """
        r.status IN ('approved','waiting') AND NOT EXISTS (
            SELECT FROM cp_booking_state b JOIN cp_asset a ON a.id=b.asset_id
            WHERE b.request_id=r.id AND b.state IN ('reserved','expired') AND a.office_id<>?)
        """;

    // Начало и конец срока меняют доступность без UPDATE и события о сохранении.
    public Long millisUntilNextChange() {
        return db.queryForObject("""
            SELECT ceil(extract(epoch FROM min(
                CASE WHEN lower(period) > statement_timestamp() THEN lower(period)
                     ELSE upper(period) END
            ) - statement_timestamp()) * 1000)
            FROM cp_request
            WHERE period IS NOT NULL AND upper(period) > statement_timestamp()
              AND status IN ('pending','approved','waiting','issued')
            """, Long.class);
    }

    public Map<String, Object> page(Employee user, String scope, String filter, String search, int page) {
        var args = new ArrayList<Object>();
        String condition = switch (scope) {
            case "mine" -> "r.employee_id=?";
            case "loans" -> "r.employee_id=? AND r.status='issued'";
            case "team" -> {
                Problem.require(user.manager());
                yield "e.manager_id=?";
            }
            case "desk" -> {
                Problem.require(user.keeper());
                yield VISIBLE_TO_KEEPER + " AND NOT r.expired";
            }
            case "issued" -> {
                Problem.require(user.keeper());
                yield "i.office_id=?";
            }
            default -> throw Problem.invalid("scope", "Неизвестный список");
        };
        args.add(scope.equals("desk") || scope.equals("issued") ? user.officeId() : user.id());
        condition += switch (filter) {
            case "all" -> "";
            case "active" -> " AND r.status IN ('pending','approved','waiting') AND NOT r.expired";
            case "expired" -> " AND r.expired";
            case "problem" -> " AND c.problem IS NOT NULL";
            case "unconfirmed" -> " AND i.request_id IS NOT NULL AND c.received_at IS NULL";
            case "returning" -> " AND EXISTS (SELECT FROM cp_loan WHERE request_id=r.id AND requested_at IS NOT NULL AND returned_at IS NULL)";
            case "out" -> " AND EXISTS (SELECT FROM cp_loan WHERE request_id=r.id AND returned_at IS NULL)";
            case "overdue" -> " AND upper(r.period)<=now() AND EXISTS (SELECT FROM cp_loan WHERE request_id=r.id AND returned_at IS NULL)";
            case "reserved" -> " AND " + RESERVED;
            case "pending", "approved", "waiting", "issued", "rejected", "cancelled" -> {
                args.add(filter);
                yield " AND r.status=? AND NOT r.expired";
            }
            default -> throw Problem.invalid("filter", "Неизвестный фильтр");
        };
        if (!search.isBlank()) {
            condition += """
                 AND (r.id::text=?
                   OR strpos(translate(lower(m.model || ' ' || e.full_name), ?, ?), ?) > 0
                   OR EXISTS (SELECT FROM cp_loan l JOIN cp_asset a ON a.id=l.asset_id
                              WHERE l.request_id=r.id
                              AND strpos(translate(lower(a.inventory_no), ?, ?), ?) > 0))
                """;
            String term = search.strip().toLowerCase(Locale.ROOT);
            args.add(term.replaceFirst("^№", "").strip());
            args.addAll(List.of(UPPER_RU, LOWER_RU, term, UPPER_RU, LOWER_RU, term));
        }
        String base = FROM.formatted(REQUESTS) + " WHERE " + condition;
        int total = db.queryForObject("SELECT count(*) " + base, Integer.class, args.toArray());
        int current = Math.max(0, Math.min(page, (total - 1) / 20));
        args.add(current * 20);
        String order = scope.equals("issued") || scope.equals("loans") ? "i.issued_at" : "r.created_at";
        var rows = db.queryForList(FIELDS + base + " ORDER BY " + order + " DESC, r.id DESC LIMIT 20 OFFSET ?", args.toArray());
        return Map.of("rows", rows, "total", total, "page", current);
    }

    public Map<String, Object> card(int id, Employee user) {
        // Заявка могла истечь, пока транзакция ждала FOR UPDATE.
        String current = REQUESTS_AT.formatted("statement_timestamp()");
        var rows = db.queryForList(FIELDS + """
            , e.manager_id, manager.full_name AS manager, keeper.full_name AS keeper,
              i.office_id AS source_id, c.problem, c.ticket, i.act_path
            """ + FROM.formatted(current) + """
            LEFT JOIN cp_employee manager ON manager.id = e.manager_id
            LEFT JOIN cp_employee keeper ON keeper.id = i.keeper_id
            WHERE r.id=? AND (r.employee_id=? OR e.manager_id=? OR
                (? AND (i.office_id=? OR (
            """ + VISIBLE_TO_KEEPER + "))))", id, user.id(), user.id(), user.keeper(), user.officeId(), user.officeId());
        if (rows.isEmpty()) {
            throw new Problem(404, "Карточка недоступна");
        }
        return rows.get(0);
    }

    public void lock(int id) {
        if (db.queryForList("SELECT id FROM cp_request WHERE id=? FOR UPDATE", id).isEmpty()) {
            throw new Problem(404, "Карточка недоступна");
        }
    }

    public long version(int id) {
        return db.queryForObject("SELECT max(id) FROM cp_activity WHERE request_id=?", Long.class, id);
    }

    public List<Map<String, Object>> bookings(int id) {
        return db.queryForList("""
            SELECT b.asset_id, a.inventory_no, a.working, b.state, b.booked_at, a.office_id, o.name AS office,
                   EXISTS (SELECT FROM cp_loan l WHERE l.asset_id=a.id AND l.returned_at IS NULL) AS busy
            FROM cp_booking_state b JOIN cp_asset a ON a.id=b.asset_id
            JOIN cp_office o ON o.id=a.office_id WHERE b.request_id=? ORDER BY b.id
            """, id);
    }

    public List<Map<String, Object>> loans(int id) {
        return db.queryForList("""
            SELECT l.asset_id, a.inventory_no, l.requested_at, l.returned_at, l.complete,
                   l.working, l.note, e.full_name AS accepted_by
            FROM cp_loan l JOIN cp_asset a ON a.id=l.asset_id
            LEFT JOIN cp_employee e ON e.id=l.accepted_by WHERE l.request_id=? ORDER BY a.id
            """, id);
    }

    public List<Map<String, Object>> choices(int id, int office) {
        return db.queryForList("""
            SELECT a.id, a.inventory_no FROM cp_request r
            CROSS JOIN LATERAL cp_available(r.item_id,
                coalesce(r.period, tstzrange(statement_timestamp(), 'infinity'))) a
            WHERE r.id=? AND a.office_id=? ORDER BY a.id
            """, id, office);
    }

    public List<Map<String, Object>> history(int id) {
        return db.queryForList("""
            SELECT h.id, e.full_name AS actor, h.happened_at, h.relation_name, h.action,
                   h.after_row->>'status' AS status, h.after_row->>'revision' AS revision,
                   h.after_row->>'quantity' AS quantity, m.model, a.inventory_no,
                   coalesce(h.after_row->>'comment', h.after_row->>'wait_reason',
                            h.after_row->>'problem', h.after_row->>'note', h.after_row->>'reason') AS note,
                   (h.after_row->>'approved')::boolean AS approved,
                   h.after_row->>'returned_at' IS NOT NULL AS returned
            FROM cp_activity h JOIN cp_employee e ON e.id=h.actor_id
            LEFT JOIN cp_asset a ON a.id=(h.after_row->>'asset_id')::int
            LEFT JOIN cp_item m ON m.id=(h.after_row->>'item_id')::int
            WHERE h.request_id=? ORDER BY h.id DESC
            """, id);
    }
}
