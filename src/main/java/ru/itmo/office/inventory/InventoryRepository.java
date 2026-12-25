package ru.itmo.office.inventory;

import java.time.OffsetDateTime;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

@Repository
public class InventoryRepository {
    private final JdbcTemplate db;

    public InventoryRepository(JdbcTemplate db) {
        this.db = db;
    }

    public List<Map<String, Object>> catalog() {
        return db.queryForList("""
            SELECT m.id, m.model, m.kind, o.id AS office_id, o.name AS office, coalesce(c.available,0) AS available
            FROM cp_item m CROSS JOIN cp_office o
            LEFT JOIN cp_catalog c ON c.office_id=o.id AND c.item_id=m.id
            ORDER BY m.model, m.id, o.id
            """);
    }

    public List<Map<String, Object>> onDates(OffsetDateTime starts, OffsetDateTime ends) {
        return db.queryForList("""
            SELECT m.id, m.model, m.kind, o.id AS office_id, o.name AS office, count(a.id)::int AS available
            FROM cp_item m CROSS JOIN cp_office o
            LEFT JOIN LATERAL cp_available(m.id, tstzrange(?,?)) a ON a.office_id=o.id
            WHERE m.kind='equipment' GROUP BY m.id, o.id ORDER BY m.model, m.id, o.id
            """, starts, ends);
    }

    public List<Map<String, Object>> assets(int office) {
        return db.queryForList("""
            SELECT a.id, a.item_id, m.model, a.inventory_no, a.working, l.request_id, l.requested_at,
                   (SELECT min(lower(period)) FROM cp_booking_state b
                     WHERE b.asset_id=a.id AND b.state='reserved') AS next_booking
            FROM cp_asset a JOIN cp_item m ON m.id=a.item_id
            LEFT JOIN cp_loan l ON l.asset_id=a.id AND l.returned_at IS NULL
            WHERE a.office_id=? ORDER BY a.id DESC
            """, office);
    }

    public List<Map<String, Object>> history(int office, int item, Integer asset) {
        return db.queryForList("""
            SELECT h.id, e.full_name AS actor, h.happened_at, h.action,
                   h.before_row->>'quantity' AS previous, h.after_row->>'quantity' AS quantity,
                   (h.after_row->>'working')::boolean AS working, h.after_row->>'inventory_no' AS inventory_no
            FROM cp_log h JOIN cp_employee e ON e.id=h.actor_id
            WHERE h.relation_name=? AND h.after_row->>'office_id'=? AND h.after_row->>'item_id'=?
              AND (?::int IS NULL OR (h.after_row->>'id')::int=?)
            ORDER BY h.id DESC
            """, asset == null ? "cp_stock" : "cp_asset", Integer.toString(office), Integer.toString(item), asset, asset);
    }

    public int addModel(String model, String kind) {
        return db.queryForObject("INSERT INTO cp_item(model,kind) VALUES (?,?) RETURNING id",
            Integer.class, model, kind);
    }

    // Для складского учёта на втором этапе предусмотрены inventory_guard и write_log.
    public boolean stock(int office, int item, int previous, int quantity) {
        if (previous == 0) {
            db.update("INSERT INTO cp_stock VALUES (?,?,0) ON CONFLICT DO NOTHING", office, item);
        }
        return db.update("UPDATE cp_stock SET quantity=? WHERE office_id=? AND item_id=? AND quantity=?",
                quantity, office, item, previous) == 1;
    }

    public void add(int office, int item, String number) {
        db.update("INSERT INTO cp_asset(office_id,item_id,inventory_no) VALUES (?,?,?)", office, item, number);
    }

    public boolean change(int office, int asset, boolean working) {
        return db.update("UPDATE cp_asset SET working=? WHERE office_id=? AND id=? AND working<>?",
                working, office, asset, working) == 1;
    }
}
