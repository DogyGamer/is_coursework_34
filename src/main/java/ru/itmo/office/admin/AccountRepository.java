package ru.itmo.office.admin;

import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import ru.itmo.office.admin.AccountController.Profile;
import ru.itmo.office.auth.Employee;
import ru.itmo.office.common.Problem;

@Repository
public class AccountRepository {
    private final JdbcTemplate db;

    public AccountRepository(JdbcTemplate db) {
        this.db = db;
    }

    public record Account(int id, String login, String name, int officeId, String office, String[] managedOffices,
                          Integer managerId, boolean keeper, boolean manager, boolean enabled,
                          boolean admin, int version) {}

    public List<Account> employees() {
        return db.query("""
            SELECT e.id, e.login, e.full_name, e.office_id, o.name AS office, e.manager_id, e.is_keeper,
                   ARRAY(SELECT name FROM cp_office WHERE manager_id=e.id ORDER BY name) AS managed,
                   EXISTS (SELECT FROM cp_office o WHERE o.manager_id=e.id) OR e.manager_id IS NULL AS manager,
                   coalesce(a.enabled, false) AS enabled, coalesce(a.admin, false) AS admin,
                   coalesce(a.version, 0) AS version
            FROM cp_employee e JOIN cp_office o ON o.id=e.office_id
            LEFT JOIN cp_account a ON a.employee_id=e.id
            ORDER BY (e.manager_id IS NULL) DESC, manager DESC, e.is_keeper DESC, e.id
            """, (rs, row) -> new Account(rs.getInt("id"), rs.getString("login"), rs.getString("full_name"),
                rs.getInt("office_id"), rs.getString("office"), (String[]) rs.getArray("managed").getArray(),
                rs.getObject("manager_id", Integer.class), rs.getBoolean("is_keeper"),
                rs.getBoolean("manager"), rs.getBoolean("enabled"), rs.getBoolean("admin"), rs.getInt("version")));
    }

    public void lockDirectory() {
        // Пока меняется структура, другие операции записи ждут. Чтение доступно.
        db.execute("LOCK TABLE cp_employee IN SHARE ROW EXCLUSIVE MODE");
    }

    public int create(String login, Profile p) {
        return db.queryForObject("""
            INSERT INTO cp_employee(login,full_name,office_id,manager_id)
            SELECT ?, ?, id, manager_id FROM cp_office WHERE id=? RETURNING id
            """, Integer.class, login, p.name(), p.officeId());
    }

    public void edit(int id, Profile p) {
        db.update("UPDATE cp_employee SET full_name=?, office_id=? WHERE id=?", p.name(), p.officeId(), id);
        db.update("UPDATE cp_account SET version=version+1 WHERE employee_id=?", id);
    }

    public void refreshStaff() {
        db.queryForObject("SELECT cp_refresh_staff()", Object.class);
    }

    public void setPassword(int id, String hash) {
        db.update("""
            INSERT INTO cp_account(employee_id, password_hash) VALUES (?, ?)
            ON CONFLICT (employee_id) DO UPDATE
            SET password_hash=EXCLUDED.password_hash, version=cp_account.version+1,
                session_version=cp_account.session_version+1
            """, id, hash);
    }

    public void setAdmin(int id, boolean admin) {
        db.update("""
            UPDATE cp_account SET admin=?, version=version+1, session_version=session_version+1
            WHERE employee_id=?
            """, admin, id);
    }

    public void setEnabled(int id, boolean enabled) {
        db.update("UPDATE cp_account SET enabled=?, version=version+1, session_version=session_version+1 WHERE employee_id=?", enabled, id);
    }

    public void log(int id, String actor, String action) {
        db.update("INSERT INTO cp_account_log(employee_id, actor, action) VALUES (?, ?, ?)", id, actor, action);
    }

    // Помимо собственной команды доступны контакты офисов и участники общих операций.
    public Map<String, Object> contact(String login, Employee viewer) {
        var people = db.queryForList("""
            SELECT e.id, e.full_name AS name, e.login, o.name AS office, e.manager_id IS NULL AS director,
                   e.is_keeper AS keeper, o.deputy_id IS NOT DISTINCT FROM e.id AS deputy
            FROM cp_employee e JOIN cp_office o ON o.id=e.office_id
            WHERE e.login=? AND (
                ? OR e.id=? OR e.manager_id=?
                OR e.manager_id IS NULL OR e.is_keeper OR EXISTS (SELECT FROM cp_office WHERE manager_id=e.id)
                OR (? AND EXISTS (SELECT FROM cp_request WHERE employee_id=e.id))
                OR (? AND EXISTS (
                    SELECT FROM cp_request r LEFT JOIN cp_issue i ON i.request_id=r.id
                    WHERE r.employee_id=e.id AND (
                        i.office_id=? OR (
                            r.status IN ('approved','waiting') AND (r.period IS NULL OR upper(r.period)>now())
                            AND NOT EXISTS (
                                SELECT FROM cp_booking_state b JOIN cp_asset a ON a.id=b.asset_id
                                WHERE b.request_id=r.id AND b.state='reserved' AND a.office_id<>?
                            )
                        )
                    )
                ))
                OR EXISTS (
                    SELECT FROM cp_request r JOIN cp_employee owner ON owner.id=r.employee_id
                    JOIN cp_activity h ON h.request_id=r.id
                    WHERE h.actor_id=e.id AND (? OR r.employee_id=? OR owner.manager_id=?))
            )
            """, login, viewer.admin(), viewer.id(), viewer.id(), viewer.director(),
                 viewer.keeper(), viewer.officeId(), viewer.officeId(), viewer.director(), viewer.id(), viewer.id());
        if (people.isEmpty()) throw new Problem(404, "Сотрудник не найден");
        var contact = people.get(0);
        contact.put("offices", db.queryForList(
            "SELECT name FROM cp_office WHERE manager_id=? ORDER BY name", String.class, contact.get("id")));
        contact.put("managers", db.queryForList("""
            WITH RECURSIVE hierarchy AS (
                SELECT id, manager_id, full_name, login, 0 AS level FROM cp_employee WHERE login=?
                UNION ALL
                SELECT e.id, e.manager_id, e.full_name, e.login, h.level+1
                FROM hierarchy h JOIN cp_employee e ON e.id=h.manager_id
            )
            SELECT full_name AS name, login FROM hierarchy WHERE level>0 ORDER BY level
            """, login));
        return contact;
    }
}
