package ru.itmo.office.admin;

import java.util.List;
import java.util.Map;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
public class AccountController {
    static final String LOGIN_PATTERN = "[a-zA-Z][a-zA-Z0-9._-]{2,39}";
    static final String LOGIN_MESSAGE =
        "От 3 до 40 символов. Начните с латинской буквы. Допустимы цифры, точка, дефис и подчёркивание";

    private final AccountService service;
    private final JournalRepository journal;

    public AccountController(AccountService service, JournalRepository journal) {
        this.service = service;
        this.journal = journal;
    }

    public record Profile(
        @NotBlank(message = "Укажите ФИО")
        @Size(max = 120, message = "Не более 120 символов") String name,
        @NotNull(message = "Выберите офис") @Positive(message = "Выберите офис") Integer officeId
    ) {}

    public record Create(
        @NotBlank(message = "Укажите логин")
        @Pattern(regexp = LOGIN_PATTERN, message = LOGIN_MESSAGE) String login,
        String password,
        @Valid @NotNull(message = "Заполните данные сотрудника") Profile profile,
        String role, Integer officeVersion
    ) {}

    public record Member(@Positive(message = "Выберите сотрудника") int id,
                         @Positive(message = "Обновите данные сотрудника") int version) {}
    public record Transfer(
        @NotNull(message = "Выберите офис") @Positive(message = "Выберите офис") Integer officeId,
        @NotEmpty(message = "Выберите сотрудников") List<@NotNull(message = "Выберите сотрудника из списка") @Valid Member> members
    ) {}

    public record Password(String password) {}
    public record AdminRight(@NotNull(message = "Укажите права администратора") Boolean admin) {}
    public record Access(@NotNull(message = "Укажите статус") Boolean enabled) {}

    @GetMapping("/accounts")
    public Map<String, Object> accounts() {
        return service.directory();
    }

    @GetMapping("/people/{login}")
    public Map<String, Object> contact(@PathVariable String login) {
        return service.contact(login);
    }

    @GetMapping("/admin/history")
    public Map<String,Object> history(@RequestParam(defaultValue = "all") String category,
                                      @RequestParam(defaultValue = "") String search,
                                      @RequestParam(defaultValue = "0") int page) {
        return journal.page(category, search, page);
    }

    @PostMapping("/accounts")
    public Map<String, Integer> create(@Valid @RequestBody Create form) {
        return Map.of("id", service.create(form));
    }

    @PostMapping("/accounts/transfer")
    public void transfer(@Valid @RequestBody Transfer form) {
        service.transfer(form);
    }

    @PostMapping("/accounts/{id}")
    public void edit(@PathVariable int id, @RequestParam int version, @Valid @RequestBody Profile profile) {
        service.edit(id, version, profile);
    }

    @PostMapping("/admin/accounts/{id}/password")
    public void password(@PathVariable int id, @RequestParam int version, @RequestBody Password form) {
        service.password(id, version, form.password());
    }

    @PostMapping("/admin/accounts/{id}/admin")
    public void admin(@PathVariable int id, @RequestParam int version, @Valid @RequestBody AdminRight form) {
        service.admin(id, version, form.admin());
    }

    @PostMapping("/accounts/{id}/access")
    public void access(@PathVariable int id, @RequestParam int version, @Valid @RequestBody Access form) {
        service.access(id, version, form.enabled());
    }
}
