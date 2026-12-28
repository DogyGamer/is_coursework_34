package ru.itmo.office.inventory;

import java.time.OffsetDateTime;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import ru.itmo.office.auth.Employee;

@Repository
public class InventoryRepository {
    private final JdbcTemplate db;

    public InventoryRepository(JdbcTemplate db) {
        this.db = db;
    }

    public List<Map<String, Object>> catalog() {
        return db.queryForList("""
            SELECT m.id, m.model, m.kind, o.id AS office_id, o.name AS office, coalesce(c.available,0) AS available,
                   CASE WHEN m.kind='device' THEN c.item_id IS NOT NULL
                        ELSE EXISTS (SELECT FROM cp_asset a WHERE a.item_id=m.id AND a.office_id=o.id
                                     AND a.archived_at IS NULL) END AS registered
            FROM cp_models m CROSS JOIN cp_office o
            LEFT JOIN cp_catalog c ON c.office_id=o.id AND c.item_id=m.id
            WHERE NOT m.retired ORDER BY m.model, m.id, o.id
            """);
    }

    public List<Map<String, Object>> onDates(OffsetDateTime starts, OffsetDateTime ends) {
        return db.queryForList("""
            SELECT m.id, m.model, m.kind, o.id AS office_id, o.name AS office, count(a.id)::int AS available,
                   EXISTS (SELECT FROM cp_asset x WHERE x.item_id=m.id AND x.office_id=o.id
                           AND x.archived_at IS NULL) AS registered
            FROM cp_models m CROSS JOIN cp_office o
            LEFT JOIN LATERAL cp_available(m.id, tstzrange(?,?)) a ON a.office_id=o.id
            WHERE m.kind='equipment' AND NOT m.retired GROUP BY m.id, m.model, m.kind, o.id ORDER BY m.model, m.id, o.id
            """, starts, ends);
    }

    public List<Map<String, Object>> models() {
        return db.queryForList("SELECT * FROM cp_models WHERE kind='equipment' ORDER BY model");
    }

    public boolean hasModel(int id, String kind) {
        return !db.queryForList("SELECT id FROM cp_item WHERE id=? AND kind=? FOR SHARE", id, kind).isEmpty();
    }

    public List<Map<String, Object>> offices(int employee) {
        return db.queryForList("SELECT id, name FROM cp_office WHERE cp_stock_access(id,?) ORDER BY name", employee);
    }

    public List<Map<String, Object>> assets(int office, boolean archived, Employee viewer) {
        // Ответственный видит получателя своей выдачи, руководитель — только подчинённых.
        boolean showAll = viewer.admin() || viewer.keeper() && viewer.officeId() == office;
        return db.queryForList("""
            SELECT a.id, a.item_id, m.model, a.inventory_no, a.working, a.incomplete, l.request_id, l.requested_at, c.received_at,
                   e.full_name AS holder, e.login AS holder_login,
                   a.version, a.archived_at, a.archive_reason, cp_reservations(a.id) AS reservations,
                   NOT EXISTS (SELECT FROM cp_asset x WHERE x.item_id=a.item_id AND x.id<>a.id
                       AND x.archived_at IS NULL) AS last,
                   (SELECT min(lower(period)) FROM cp_booking_state b
                     WHERE b.asset_id=a.id AND b.state='reserved') AS next_booking
            FROM cp_asset a JOIN cp_item m ON m.id=a.item_id
            LEFT JOIN cp_loan l ON l.asset_id=a.id AND l.returned_at IS NULL
            LEFT JOIN cp_receipt_state c ON c.request_id=l.request_id
            LEFT JOIN cp_request r ON r.id=l.request_id
            LEFT JOIN cp_employee e ON e.id=r.employee_id AND (? OR e.manager_id=? OR e.id=?)
            WHERE a.office_id=? AND (a.archived_at IS NOT NULL)=? ORDER BY a.archived_at DESC, a.id DESC
            """, showAll, viewer.id(), viewer.id(), office, archived);
    }

    public List<Map<String, Object>> history(int office, int item, Integer asset) {
        if (asset == null) {
            return db.queryForList("""
                SELECT h.id, e.full_name AS actor, e.login AS actor_login, h.happened_at, h.relation_name,
                       h.before_row->>'quantity' AS previous, h.after_row->>'quantity' AS quantity,
                       h.after_row->>'note' AS note
                FROM cp_log h JOIN cp_employee e ON e.id=h.actor_id
                WHERE ((h.relation_name='cp_stock' AND h.after_row->>'office_id'=?)
                        OR (h.relation_name='cp_label' AND h.after_row->>'asset_id' IS NULL))
                    AND h.after_row->>'item_id'=?
                ORDER BY h.id DESC
                """, Integer.toString(office), Integer.toString(item));
        }
        // Жалоба относится ко всей выдаче. Возврат и состояние — к одному номеру.
        return db.queryForList("""
            SELECT h.id, e.full_name AS actor, e.login AS actor_login, h.happened_at,
                   h.relation_name, h.action, h.request_id,
                   h.after_row->>'archive_reason' AS archive_reason,
                   (h.after_row->>'incomplete')::boolean AS incomplete,
                   (h.before_row->>'incomplete')::boolean AS was_incomplete,
                   h.before_row->>'archived_at' IS NOT NULL AS restored,
                   (h.after_row->>'working')::boolean AS working,
                   (h.after_row->>'complete')::boolean AS complete,
                   h.after_row->>'returned_at' IS NOT NULL AS returned,
                   h.after_row->>'problem' IS NOT NULL AS problem,
                   h.after_row->>'note' AS note
            FROM cp_visible_activity h JOIN cp_employee e ON e.id=h.actor_id
            JOIN cp_asset a ON a.id=? AND a.office_id=? AND a.item_id=?
            WHERE (h.relation_name='cp_asset' AND h.after_row->>'id'=a.id::text
                   AND (h.action='INSERT' OR h.before_row->>'working' IS DISTINCT FROM h.after_row->>'working'
                        OR h.before_row->>'archived_at' IS DISTINCT FROM h.after_row->>'archived_at'))
               OR (h.relation_name='cp_label' AND h.after_row->>'item_id'=a.item_id::text
                   AND (h.after_row->>'asset_id' IS NULL OR h.after_row->>'asset_id'=a.id::text))
               OR (h.relation_name IN ('cp_booking','cp_loan','cp_correction') AND h.after_row->>'asset_id'=a.id::text)
               OR ((h.relation_name='cp_receipt' OR (h.relation_name='cp_correction' AND h.after_row->>'asset_id' IS NULL
                    AND h.after_row->>'action' IN ('verify','undo_verify','resolve','reconsider'))) AND EXISTS (
                      SELECT FROM cp_loan l WHERE l.request_id=h.request_id AND l.asset_id=a.id))
            ORDER BY h.id DESC
            """, asset, office, item);
    }

    public void label(int item, InventoryController.Label form) {
        db.update("CALL cp_fix_label(?,?::int,?,?,?)",
                item, form.assetId(), form.original(), form.label(), form.reason());
    }

    public int addModel(String model, String kind) {
        return db.queryForObject("INSERT INTO cp_item(model,kind) VALUES (?,?) RETURNING id",
            Integer.class, model, kind);
    }

    // Нулевой остаток — уже заведённая позиция. Добавление не должно менять её количество.
    public boolean addStock(int office, int item, int quantity) {
        return db.update("""
            INSERT INTO cp_stock(office_id,item_id,quantity) VALUES (?,?,?)
            ON CONFLICT (office_id,item_id) DO NOTHING
            """, office, item, quantity) == 1;
    }

    public boolean changeStock(int office, int item, int previous, int quantity) {
        if (previous == quantity) {
            // Проверяем актуальность остатка без UPDATE, чтобы не записать в журнал «5 → 5».
            return !db.queryForList("SELECT 1 FROM cp_stock WHERE office_id=? AND item_id=? AND quantity=? FOR UPDATE",
                    office, item, previous).isEmpty();
        }
        return db.update("UPDATE cp_stock SET quantity=? WHERE office_id=? AND item_id=? AND quantity=?",
                quantity, office, item, previous) == 1;
    }

    public void add(int office, int item, String number) {
        db.update("INSERT INTO cp_asset(office_id,item_id,inventory_no) VALUES (?,?,?)", office, item, number);
    }

    public boolean change(int office, int asset, boolean working, int version) {
        return db.update("""
            UPDATE cp_asset SET working=? WHERE office_id=? AND id=? AND working<>?
                AND archived_at IS NULL AND version=?
            """, working, office, asset, working, version) == 1;
    }

    public void archive(int office, int asset, InventoryController.Archive form) {
        db.update("CALL cp_archive(?,?,?,?,?,?)",
            office, asset, form.version(), form.reservations(), form.last(), form.reason());
    }

    public boolean restore(int office, int asset, int version, boolean working) {
        db.queryForList("""
            SELECT m.id FROM cp_item m JOIN cp_asset a ON a.item_id=m.id
            WHERE a.id=? AND a.office_id=? FOR SHARE OF m
            """, asset, office);
        return db.update("""
            UPDATE cp_asset SET archived_at=NULL, archive_reason=NULL, working=?
            WHERE office_id=? AND id=? AND version=? AND archived_at IS NOT NULL
            """, working, office, asset, version) == 1;
    }
}
