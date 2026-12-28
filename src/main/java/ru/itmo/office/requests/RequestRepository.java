package ru.itmo.office.requests;

import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import ru.itmo.office.auth.Employee;
import ru.itmo.office.common.FormText;
import ru.itmo.office.common.Problem;

@Repository
public class RequestRepository {
    private final JdbcTemplate db;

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
        JOIN cp_models m ON m.id = r.item_id JOIN cp_office o ON o.id = e.office_id
        LEFT JOIN cp_account account ON account.employee_id=e.id
        LEFT JOIN cp_issue_summary i ON i.request_id = r.id
        LEFT JOIN cp_office src ON src.id = i.office_id
        LEFT JOIN cp_receipt_state c ON c.request_id = r.id
        """;

    // Представление пересчитывает срок на каждом SELECT. Берём обе стадии
    // незакрытой брони и проверяем срок по тому же времени, что и у заявки.
    private static final String RESERVED = """
        NOT r.expired AND EXISTS (
            SELECT FROM cp_booking_state b
            WHERE b.request_id=r.id AND b.state IN ('reserved','expired'))
        """;

    private static final String FIELDS = """
        SELECT r.id, r.employee_id, e.full_name AS employee, e.login AS employee_login, o.name AS office, r.item_id,
               e.office_id, m.model, m.kind, m.retired, r.quantity, r.reason,
               r.revision, r.status, r.wait_reason, account.enabled IS NOT TRUE AS blocked,
               coalesce(i.actual_quantity=0,false) AS voided, coalesce(i.lost,false) AS lost,
               coalesce(c.resolved,false) AS resolved, coalesce(c.verified,false) AS verified,
               r.expired, r.in_period,
               r.created_at, lower(r.period) AS starts, upper(r.period) AS ends,
               i.issued_at, src.name AS source, c.received_at, c.problem IS NOT NULL AS problem_reported,
               EXISTS (SELECT FROM cp_loan l WHERE l.request_id=r.id AND l.returned_at IS NULL
                       AND l.requested_at IS NOT NULL) AS returning,
               EXISTS (SELECT FROM cp_loan l WHERE l.request_id=r.id AND l.returned_at IS NULL) AS on_loan,
               (%s) AS reserved
        """.formatted(RESERVED);

    private static final String VISIBLE_TO_KEEPER = """
        r.status IN ('approved','waiting')
        AND NOT EXISTS (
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
            case "admin" -> {
                Problem.require(user.admin());
                yield "true";
            }
            case "company" -> {
                Problem.require(user.director());
                yield "true";
            }
            case "mine" -> "r.employee_id=?";
            case "loans" -> "r.employee_id=? AND r.status='issued'";
            case "team" -> {
                Problem.require(user.manager());
                // Директор согласует свою заявку сам. В подчинённые его не добавляем.
                yield "coalesce(e.manager_id, e.id)=?";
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
        if (!scope.equals("admin") && !scope.equals("company")) {
            args.add(scope.equals("desk") || scope.equals("issued") ? user.officeId() : user.id());
        }
        condition += switch (filter) {
            case "all" -> "";
            case "local", "remote" -> {
                if (!scope.equals("desk")) throw Problem.invalid("filter", "Недоступный фильтр");
                args.add(user.officeId());
                yield filter.equals("local") ? " AND e.office_id=?" : " AND e.office_id<>?";
            }
            case "active" -> " AND r.status IN ('pending','approved','waiting') AND NOT r.expired";
            case "expired" -> " AND r.expired";
            case "blocked" -> {
                Problem.require(user.admin());
                yield """
                     AND account.enabled IS NOT TRUE AND (
                         (r.status IN ('pending','approved','waiting') AND NOT r.expired)
                         OR EXISTS (SELECT FROM cp_loan WHERE request_id=r.id AND returned_at IS NULL)
                         OR (m.kind='device' AND i.actual_quantity>0 AND c.received_at IS NULL))
                    """;
            }
            case "corrected" -> " AND EXISTS (SELECT FROM cp_correction WHERE request_id=r.id)";
            case "voided" -> " AND i.actual_quantity=0";
            case "lost" -> " AND i.lost";
            case "problem" -> " AND c.problem IS NOT NULL AND NOT c.resolved";
            case "unconfirmed" -> """
                 AND i.actual_quantity>0 AND c.received_at IS NULL AND (m.kind='device' OR
                    EXISTS (SELECT FROM cp_loan WHERE request_id=r.id AND returned_at IS NULL))
                """;
            case "returning" -> " AND c.received_at IS NOT NULL AND EXISTS (SELECT FROM cp_loan WHERE request_id=r.id AND requested_at IS NOT NULL AND returned_at IS NULL)";
            case "out" -> " AND c.received_at IS NOT NULL AND EXISTS (SELECT FROM cp_loan WHERE request_id=r.id AND returned_at IS NULL)";
            case "overdue" -> " AND upper(r.period)<=now() AND EXISTS (SELECT FROM cp_loan WHERE request_id=r.id AND returned_at IS NULL)";
            case "reserved" -> " AND " + RESERVED;
            case "issued" -> " AND i.actual_quantity>0";
            case "pending", "approved", "waiting", "rejected", "cancelled" -> {
                args.add(filter);
                yield " AND r.status=? AND NOT r.expired";
            }
            default -> throw Problem.invalid("filter", "Неизвестный фильтр");
        };
        String term = FormText.normalize(search);
        String number = FormText.requestNumber(term);
        if (number != null) {
            condition += " AND r.id::text=?";
            args.add(number);
        } else if (!term.isEmpty()) {
            condition += """
                 AND (r.id::text=?
                   OR strpos(cp_key(m.model || ' ' || e.full_name || ' ' || e.login || ' ' || o.name), cp_key(?)) > 0
                   OR EXISTS (SELECT FROM cp_loan l JOIN cp_asset a ON a.id=l.asset_id
                              WHERE l.request_id=r.id AND strpos(cp_key(a.inventory_no), cp_key(?)) > 0)
                   OR EXISTS (SELECT FROM cp_booking_state b JOIN cp_asset a ON a.id=b.asset_id
                              WHERE b.request_id=r.id AND b.state='reserved'
                                AND strpos(cp_key(a.inventory_no), cp_key(?)) > 0))
                """;
            args.addAll(List.of(term, term, term, term));
        }
        String base = FROM.formatted(REQUESTS) + " WHERE " + condition;
        int total = db.queryForObject("SELECT count(*) " + base, Integer.class, args.toArray());
        int current = Math.max(0, Math.min(page, (total - 1) / 20));
        String order = scope.equals("issued") || scope.equals("loans") ? "i.issued_at" : "r.created_at";
        if (term.matches("[0-9]+")) {
            // Номер заявки имеет приоритет над совпадением в названии модели.
            order = "(r.id::text=?) DESC, " + order;
            args.add(term);
        }
        args.add(current * 20);
        var rows = db.queryForList(FIELDS + base + " ORDER BY " + order + " DESC, r.id DESC LIMIT 20 OFFSET ?", args.toArray());
        return Map.of("rows", rows, "total", total, "page", current);
    }

    public Map<String, Object> card(int id, Employee user) {
        // Заявка могла истечь, пока транзакция ждала FOR UPDATE.
        String current = REQUESTS_AT.formatted("statement_timestamp()");
        var rows = db.queryForList(FIELDS + """
            , coalesce(e.manager_id, e.id) AS current_manager_id, manager.id AS manager_id,
              manager.full_name AS manager, manager.login AS manager_login,
              keeper.full_name AS keeper, keeper.login AS keeper_login,
              assigned.id AS assigned_id, assigned.full_name AS assigned_name, assigned.login AS assigned_login,
              deputy.full_name AS deputy_name, deputy.login AS deputy_login,
              reserved.office_id AS booked_office,
              CASE WHEN m.kind='device' AND ? THEN coalesce(stock.quantity,0) END AS device_available,
              i.office_id AS source_id, c.problem, c.ticket, i.act_path
            """ + FROM.formatted(current) + """
            LEFT JOIN cp_decision decision ON decision.request_id=r.id AND decision.revision=r.revision
            JOIN cp_employee manager ON manager.id=coalesce(decision.manager_id,e.manager_id,e.id)
            LEFT JOIN cp_employee keeper ON keeper.id=i.keeper_id
            LEFT JOIN LATERAL (
                SELECT a.office_id, src.keeper_id, src.deputy_id FROM cp_booking_state b
                JOIN cp_asset a ON a.id=b.asset_id JOIN cp_office src ON src.id=a.office_id
                WHERE b.request_id=r.id AND b.state='reserved' LIMIT 1
            ) reserved ON true
            LEFT JOIN cp_employee assigned ON assigned.id=reserved.keeper_id
            LEFT JOIN cp_employee deputy ON deputy.id=reserved.deputy_id
            LEFT JOIN cp_stock stock ON stock.item_id=r.item_id AND stock.office_id=?
            WHERE r.id=? AND (? OR r.employee_id=? OR e.manager_id=? OR
                (? AND (i.office_id=? OR (
            """ + VISIBLE_TO_KEEPER + "))))", user.keeper(), user.officeId(),
                id, user.admin() || user.director(), user.id(), user.id(), user.keeper(), user.officeId(), user.officeId());
        if (rows.isEmpty()) {
            throw new Problem(404, "Карточка недоступна");
        }
        var card = rows.get(0);
        boolean reservedHere = card.get("booked_office") == null || card.get("booked_office").equals(user.officeId());
        card.put("can_issue", user.keeper() && reservedHere && !Boolean.TRUE.equals(card.get("retired"))
                && !Boolean.TRUE.equals(card.get("blocked")));
        return card;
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
                   l.working, l.note, l.closure, e.full_name AS accepted_by, e.login AS accepted_login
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
            SELECT h.id, e.full_name AS actor, e.login AS actor_login, h.happened_at, h.relation_name, h.action,
                   h.after_row->>'status' AS status, h.after_row->>'revision' AS revision,
                   h.after_row->>'quantity' AS quantity, m.model, a.inventory_no,
                   coalesce(h.after_row->>'comment', h.after_row->>'wait_reason',
                            h.after_row->>'problem', h.after_row->>'note', h.after_row->>'reason') AS note,
                   (h.after_row->>'approved')::boolean AS approved,
                   h.after_row->>'returned_at' IS NOT NULL AS returned
            FROM cp_visible_activity h JOIN cp_employee e ON e.id=h.actor_id
            LEFT JOIN cp_asset a ON a.id=(h.after_row->>'asset_id')::int
            LEFT JOIN cp_item m ON m.id=(h.after_row->>'item_id')::int
            WHERE h.request_id=? ORDER BY h.id DESC
            """, id);
    }
}
