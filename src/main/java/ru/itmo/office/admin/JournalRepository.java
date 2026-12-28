package ru.itmo.office.admin;

import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import ru.itmo.office.common.FormText;
import ru.itmo.office.common.Problem;

@Repository
public class JournalRepository {
    private final JdbcTemplate db;
    private static final Set<String> CATEGORIES = Set.of(
        "request", "decision", "booking", "issue", "assignment", "receipt", "notice", "return", "stock", "account", "correction");

    // У каждого решения есть номер версии. При переходе к следующей версии
    // журнал сохраняет прежнюю модель и количество в before_row ровно один раз.
    private static final String HISTORY = """
        FROM (
            SELECT e.id, e.happened_at, e.category, e.relation_name, e.action, e.request_id,
                   e.actor, e.actor_name, e.login, e.full_name, e.inventory_no, e.office,
                   e.status, e.revision, e.approved, e.complete, e.working, e.returned,
                   e.archived, e.was_archived, e.condition_changed, e.incomplete, e.was_incomplete, e.previous, e.note,
                   coalesce(old.model, e.model) AS model, coalesce(old.quantity, e.quantity) AS quantity
            FROM cp_events e
            LEFT JOIN (
                SELECT h.request_id, h.before_row->>'revision' AS revision, m.model,
                       (h.before_row->>'quantity')::int AS quantity
                FROM cp_activity h JOIN cp_item m ON m.id=(h.before_row->>'item_id')::int
                WHERE h.relation_name='cp_request'
                  AND h.before_row->>'revision' <> h.after_row->>'revision'
            ) old ON e.category='decision' AND old.request_id=e.request_id AND old.revision=e.revision
        ) history WHERE true
        """;

    public JournalRepository(JdbcTemplate db) {
        this.db = db;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Map<String,Object> page(String category, String search, int page) {
        if (page<0) throw Problem.invalid("page", "Неверная страница");
        String filter = HISTORY;
        var args = new ArrayList<Object>();
        if (!category.equals("all")) {
            if (!CATEGORIES.contains(category)) throw Problem.invalid("category", "Выберите раздел журнала");
            filter += " AND category=?";
            args.add(category);
        }
        String term = FormText.normalize(search);
        String number = FormText.requestNumber(term);
        if (number != null) {
            filter += " AND request_id::text=?";
            args.add(number);
        } else if (!term.isEmpty()) {
            filter += """
                 AND (request_id::text=? OR strpos(cp_key(concat_ws(' ',actor,actor_name,login,full_name,
                    model,inventory_no,office,note,CASE WHEN category='account' THEN action END)),cp_key(?))>0)
                """;
            args.add(term);
            args.add(term);
        }
        int total = db.queryForObject("SELECT count(*) " + filter, Integer.class, args.toArray());
        int current = Math.min(page, (total-1)/20);
        args.add(current*20);
        var rows = db.queryForList("SELECT * " + filter +
            " ORDER BY happened_at DESC, id DESC LIMIT 20 OFFSET ?", args.toArray());
        return Map.of("rows", rows, "total", total, "page", current);
    }
}
