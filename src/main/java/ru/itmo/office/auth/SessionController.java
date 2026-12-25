package ru.itmo.office.auth;

import java.util.Map;
import java.security.Principal;
import org.springframework.security.web.csrf.CsrfToken;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
public class SessionController {
    private final Employees employees;

    public SessionController(Employees employees) {
        this.employees = employees;
    }

    @GetMapping("/csrf")
    public Map<String, Object> csrf(CsrfToken token, Principal principal) {
        return Map.of("token", token.getToken(), "loggedIn", principal != null);
    }

    @GetMapping("/me")
    public Employee me() {
        return employees.current();
    }
}
