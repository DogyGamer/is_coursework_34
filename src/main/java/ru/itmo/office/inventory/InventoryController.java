package ru.itmo.office.inventory;

import java.time.OffsetDateTime;
import java.util.*;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import org.springframework.web.bind.annotation.*;

@RestController
@RequestMapping("/api")
public class InventoryController {
    private final InventoryService service;

    public InventoryController(InventoryService service) {
        this.service = service;
    }

    public record Model(
        @NotBlank(message = "Укажите модель")
        @Size(max = 120, message = "Не более 120 символов") String model,
        @NotNull(message = "Выберите тип")
        @Pattern(regexp = "device|equipment", message = "Выберите тип") String kind,
        @Min(value = 0, message = "Остаток не может быть отрицательным") Integer quantity
    ) {}

    public record InitialStock(
        @NotNull(message = "Выберите модель")
        @Positive(message = "Выберите модель") Integer itemId,
        @NotNull(message = "Укажите остаток")
        @Min(value = 0, message = "Остаток не может быть отрицательным") Integer quantity
    ) {}

    public record Stock(
        @NotNull(message = "Обновите данные об остатке")
        @Min(value = 0, message = "Проверьте исходный остаток") Integer previous,
        @NotNull(message = "Укажите остаток")
        @Min(value = 0, message = "Остаток не может быть отрицательным") Integer quantity
    ) {}

    public record Asset(
        @Positive(message = "Выберите модель") Integer itemId,
        @Size(max = 120, message = "Не более 120 символов") String model,
        @NotBlank(message = "Укажите инвентарный номер")
        @Size(max = 8100, message = "Не более 100 номеров по 80 символов") String inventoryNo
    ) {}

    public record Condition(
        @NotNull(message = "Укажите состояние") Boolean working,
        @Positive(message = "Обновите данные экземпляра") int version
    ) {}

    public record Restore(Boolean working) {}

    public record Label(
        @Positive(message = "Выберите экземпляр") Integer assetId,
        @NotBlank(message = "Откройте форму заново") String original,
        @NotBlank(message = "Укажите новое значение")
        @Size(max = 120, message = "Не более 120 символов") String label,
        @NotBlank(message = "Укажите причину исправления")
        @Size(max = 500, message = "Не более 500 символов") String reason
    ) {}

    public record Archive(
        @Positive(message = "Обновите данные экземпляра") int version,
        @NotNull(message = "Проверьте брони") String reservations,
        @NotNull(message = "Обновите данные модели") Boolean last,
        @NotBlank(message = "Укажите причину списания")
        @Size(max = 500, message = "Не более 500 символов") String reason
    ) {}

    @GetMapping("/catalog")
    public List<Map<String, Object>> catalog(@RequestParam(required = false) OffsetDateTime starts,
                                           @RequestParam(required = false) OffsetDateTime ends) {
        return service.catalog(starts, ends);
    }

    @GetMapping("/inventory")
    public List<Map<String, Object>> assets(@RequestParam(required = false) Integer officeId,
                                            @RequestParam(defaultValue = "false") boolean archived) {
        return service.assets(officeId, archived);
    }

    @GetMapping("/inventory/offices")
    public List<Map<String, Object>> offices() {
        return service.offices();
    }

    @GetMapping("/inventory/models")
    public List<Map<String, Object>> models() {
        return service.models();
    }

    @GetMapping("/inventory/history/{item}")
    public List<Map<String, Object>> history(@PathVariable int item, @RequestParam(required = false) Integer asset,
                                            @RequestParam(required = false) Integer officeId) {
        return service.history(officeId, item, asset);
    }

    @PostMapping("/inventory/models")
    public Map<String, Integer> model(@Valid @RequestBody Model form, @RequestParam(required = false) Integer officeId) {
        return Map.of("id", service.model(officeId, form));
    }

    @PostMapping("/inventory/models/{item}/label")
    public void label(@PathVariable int item, @Valid @RequestBody Label form) {
        service.label(item, form);
    }

    @PostMapping("/inventory/stock")
    public void addStock(@Valid @RequestBody InitialStock form, @RequestParam int officeId) {
        service.addStock(officeId, form);
    }

    @PostMapping("/inventory/stock/{item}")
    public void stock(@PathVariable int item, @Valid @RequestBody Stock form,
                      @RequestParam(required = false) Integer officeId) {
        service.stock(officeId, item, form.previous(), form.quantity());
    }

    @PostMapping("/inventory/assets")
    public void add(@Valid @RequestBody Asset form, @RequestParam(required = false) Integer officeId) {
        service.add(officeId, form);
    }

    @PostMapping("/inventory/assets/{id}")
    public void change(@PathVariable int id, @Valid @RequestBody Condition form,
                       @RequestParam(required = false) Integer officeId) {
        service.change(officeId, id, form);
    }

    @PostMapping("/inventory/assets/{id}/archive")
    public void archive(@PathVariable int id, @Valid @RequestBody Archive form,
                        @RequestParam(required = false) Integer officeId) {
        service.archive(officeId, id, form);
    }

    @PostMapping("/inventory/assets/{id}/restore")
    public void restore(@PathVariable int id, @RequestParam int version,
                        @RequestParam(required = false) Integer officeId,
                        @RequestBody(required = false) Restore form) {
        // Раньше восстановление всегда возвращало исправный экземпляр.
        boolean working = form == null || !Boolean.FALSE.equals(form.working());
        service.restore(officeId, id, version, working);
    }
}
