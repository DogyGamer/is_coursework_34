package ru.itmo.office.auth;

import java.util.Locale;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.authority.AuthorityUtils;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.userdetails.*;
import org.springframework.stereotype.Service;
import ru.itmo.office.common.Problem;

@Service
public class Employees implements UserDetailsService {
    private final JdbcTemplate db;

    public Employees(JdbcTemplate db) {
        this.db = db;
    }

    static class Login extends User {
        final int version;

        Login(String login, String hash, boolean enabled, boolean admin, int version) {
            super(login, hash, enabled, true, true, true, admin
                ? AuthorityUtils.createAuthorityList("ROLE_EMPLOYEE", "ROLE_ADMIN")
                : AuthorityUtils.createAuthorityList("ROLE_EMPLOYEE"));
            this.version = version;
        }
    }

    @Override
    public UserDetails loadUserByUsername(String login) {
        return db.query("""
            SELECT e.login, a.password_hash, a.enabled, a.admin, a.session_version FROM cp_employee e
            JOIN cp_account a ON a.employee_id = e.id WHERE e.login = ?
            """, (rs, row) -> new Login(rs.getString("login"), rs.getString("password_hash"),
                rs.getBoolean("enabled"), rs.getBoolean("admin"), rs.getInt("session_version")), login.strip().toLowerCase(Locale.ROOT))
            .stream().findFirst().orElseThrow(() -> new UsernameNotFoundException("Нет учётной записи"));
    }

    private Login currentLogin() {
        var auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || !(auth.getPrincipal() instanceof Login user)) {
            throw new Problem(401, "Сеанс завершён");
        }
        return user;
    }

    public String login() {
        return currentLogin().getUsername();
    }

    public Employee current() {
        Login session = currentLogin();
        String login = session.getUsername();
        return db.query("""
            SELECT e.*, a.admin, o.name, m.full_name AS manager, m.login AS manager_login,
                   k.id AS keeper_id, k.full_name AS keeper_name, k.login AS keeper_login,
                   s.full_name AS deputy_name, s.login AS deputy_login,
                   EXISTS (SELECT FROM cp_office WHERE manager_id=e.id) AS leads
            FROM cp_employee e JOIN cp_account a ON a.employee_id=e.id
            JOIN cp_office o ON o.id=e.office_id
            JOIN cp_employee k ON k.id=o.keeper_id
            LEFT JOIN cp_employee s ON s.id=o.deputy_id
            LEFT JOIN cp_employee m ON m.id=e.manager_id
            WHERE e.login=? AND a.enabled AND a.session_version=?
            """, (rs, row) -> new Employee(rs.getInt("id"), login, rs.getString("full_name"),
                rs.getInt("office_id"), rs.getString("name"),
                rs.getObject("manager_id", Integer.class), rs.getString("manager"), rs.getString("manager_login"),
                rs.getInt("keeper_id"), rs.getString("keeper_name"), rs.getString("keeper_login"),
                rs.getString("deputy_name"), rs.getString("deputy_login"),
                rs.getBoolean("is_keeper"), rs.getObject("manager_id") == null || rs.getBoolean("leads"),
                rs.getBoolean("leads"), rs.getBoolean("admin")), login, session.version)
            .stream().findFirst().orElseThrow(() -> new Problem(401, "Сеанс завершён"));
    }

    // Вызов только внутри транзакции. true ограничивает значение её временем жизни.
    public Employee actor() {
        // Параллельные выдачи совместимы между собой. Смена назначений ждёт конца операции.
        db.execute("LOCK TABLE cp_employee IN SHARE MODE");
        Employee employee = current();
        db.queryForObject("SELECT set_config('cp.actor', ?, true)", String.class,
                String.valueOf(employee.id()));
        return employee;
    }
}
