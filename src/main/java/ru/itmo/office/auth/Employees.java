package ru.itmo.office.auth;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.security.core.userdetails.*;
import org.springframework.stereotype.Service;

@Service
public class Employees implements UserDetailsService {
    private final JdbcTemplate db;

    public Employees(JdbcTemplate db) {
        this.db = db;
    }

    @Override
    public UserDetails loadUserByUsername(String login) {
        return db.query("""
            SELECT login, password_hash FROM cp_employee e
            JOIN cp_account a ON a.employee_id = e.id WHERE login = ?
            """, (rs, row) -> User.withUsername(rs.getString("login"))
                .password(rs.getString("password_hash")).roles("EMPLOYEE").build(), login)
            .stream().findFirst().orElseThrow(() -> new UsernameNotFoundException("Нет учётной записи"));
    }

    public Employee current() {
        String login = SecurityContextHolder.getContext().getAuthentication().getName();
        return db.queryForObject("""
            SELECT e.*, o.name, m.full_name AS manager,
                   EXISTS (SELECT FROM cp_employee WHERE manager_id = e.id) AS leads
            FROM cp_employee e JOIN cp_office o ON e.office_id = o.id
            LEFT JOIN cp_employee m ON m.id = e.manager_id WHERE e.login = ?
            """, (rs, row) -> new Employee(rs.getInt("id"), login, rs.getString("full_name"),
                rs.getInt("office_id"), rs.getString("name"), rs.getObject("manager_id", Integer.class),
                rs.getString("manager"), rs.getBoolean("is_keeper"), rs.getBoolean("leads")), login);
    }

    // Вызов только внутри транзакции. true ограничивает значение её временем жизни.
    public Employee actor() {
        Employee employee = current();
        db.queryForObject("SELECT set_config('cp.actor', ?, true)", String.class,
                String.valueOf(employee.id()));
        return employee;
    }
}
