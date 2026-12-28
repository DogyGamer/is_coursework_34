package ru.itmo.office.admin;

import java.util.List;
import java.util.Map;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import ru.itmo.office.common.Problem;

@Repository
public class OfficeRepository {
    private final JdbcTemplate db;

    public OfficeRepository(JdbcTemplate db) {
        this.db = db;
    }

    public record Office(int id, String name, int managerId, int keeperId, Integer deputyId,
                         int version, int count) {}

    public List<Office> offices() {
        return db.query("""
            SELECT o.*, count(e.id) AS staff FROM cp_office o
            LEFT JOIN cp_employee e ON e.office_id=o.id GROUP BY o.id ORDER BY o.name
            """, (rs, row) -> new Office(rs.getInt("id"), rs.getString("name"), rs.getInt("manager_id"),
                rs.getInt("keeper_id"), rs.getObject("deputy_id", Integer.class),
                rs.getInt("version"), rs.getInt("staff")));
    }

    public Office office(int id) {
        return offices().stream().filter(o -> o.id()==id).findFirst()
            .orElseThrow(() -> Problem.invalid("officeId", "Выберите существующий офис"));
    }

    public List<Map<String, Object>> contacts() {
        return db.queryForList("""
            SELECT e.id, e.full_name AS name, e.login, e.manager_id AS "managerId"
            FROM cp_employee e WHERE e.manager_id IS NULL OR e.is_keeper
                OR EXISTS (SELECT FROM cp_office o WHERE o.manager_id=e.id)
            ORDER BY e.id
            """);
    }

    public int create(String name, int managerId) {
        return db.queryForObject("INSERT INTO cp_office(name,manager_id) VALUES (?,?) RETURNING id",
            Integer.class, name, managerId);
    }

    public void firstKeeper(int officeId, int keeperId) {
        db.update("UPDATE cp_office SET keeper_id=? WHERE id=?", keeperId, officeId);
    }

    public void edit(Office old, String name, int manager, int keeper, Integer deputy) {
        int changed = db.update("""
            UPDATE cp_office SET name=?, manager_id=?, keeper_id=?, deputy_id=?, version=version+1
            WHERE id=? AND version=?
            """, name, manager, keeper, deputy, old.id(), old.version());
        if (changed!=1) throw Problem.changed();
    }
}
