package ru.itmo.office.auth;

import jakarta.servlet.DispatcherType;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.core.context.SecurityContextHolder;
import org.springframework.stereotype.Component;
import org.springframework.web.servlet.HandlerInterceptor;
import org.springframework.web.servlet.config.annotation.InterceptorRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;

@Component
public class SessionCheck implements HandlerInterceptor, WebMvcConfigurer {
    private final JdbcTemplate db;

    public SessionCheck(JdbcTemplate db) {
        this.db = db;
    }

    @Override
    public void addInterceptors(InterceptorRegistry registry) {
        registry.addInterceptor(this).addPathPatterns("/api/**");
    }

    // Смена прав, сброс пароля и блокировка завершают все старые сеансы сотрудника.
    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler)
            throws ServletException {
        if (request.getDispatcherType() != DispatcherType.REQUEST) return true;
        var auth = SecurityContextHolder.getContext().getAuthentication();
        if (auth == null || !(auth.getPrincipal() instanceof Employees.Login user)) {
            if (request.getServletPath().equals("/api/csrf")) return true;
            response.setStatus(401);
            return false;
        }

        boolean active = db.queryForObject("""
            SELECT EXISTS (
                SELECT FROM cp_account a JOIN cp_employee e ON e.id=a.employee_id
                WHERE e.login=? AND a.enabled AND a.session_version=?
            )
            """, Boolean.class, user.getUsername(), user.version);
        if (active) return true;

        request.logout();
        response.setStatus(401);
        return false;
    }
}
