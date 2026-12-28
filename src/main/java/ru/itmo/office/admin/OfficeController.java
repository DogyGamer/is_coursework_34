package ru.itmo.office.admin;

import java.util.Map;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api/offices")
public class OfficeController {
    private final OfficeService service;

    public OfficeController(OfficeService service) {
        this.service = service;
    }

    public record Keeper(
        @NotBlank(message = "Укажите ФИО") @Size(max = 120, message = "Не более 120 символов") String fullName,
        @NotBlank(message = "Укажите логин")
        @Pattern(regexp = AccountController.LOGIN_PATTERN, message = AccountController.LOGIN_MESSAGE) String login,
        String password
    ) {}

    public record NewOffice(
        @NotBlank(message = "Укажите название офиса") @Size(max = 100, message = "Не более 100 символов") String name,
        @NotNull(message = "Выберите руководителя") @Positive(message = "Выберите руководителя") Integer managerId,
        @Valid AccountController.Member transfer,
        @Valid Keeper keeper
    ) {}

    public record Edit(
        @NotBlank(message = "Укажите название офиса") @Size(max = 100, message = "Не более 100 символов") String name,
        @NotNull(message = "Выберите руководителя") @Positive(message = "Выберите руководителя") Integer managerId,
        @NotNull(message = "Выберите ответственного") @Positive(message = "Выберите ответственного") Integer keeperId,
        @Positive(message = "Выберите заместителя из списка") Integer deputyId
    ) {}

    @GetMapping
    public Map<String,Object> offices() {
        return service.directory();
    }

    @PostMapping
    public Map<String, Integer> create(@Valid @RequestBody NewOffice form) {
        return Map.of("id", service.create(form));
    }

    @PostMapping("/{id}")
    public void edit(@PathVariable int id, @RequestParam int version, @Valid @RequestBody Edit form) {
        service.edit(id, version, form);
    }
}
