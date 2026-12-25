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
        @Pattern(regexp = "device|equipment", message = "Выберите тип") String kind
    ) {}

    public record Stock(
        @NotNull(message = "Обновите данные об остатке")
        @Min(value = 0, message = "Проверьте исходный остаток") Integer previous,
        @NotNull(message = "Укажите остаток")
        @Min(value = 0, message = "Остаток не может быть отрицательным") Integer quantity
    ) {}

    public record Asset(
        @Positive(message = "Выберите модель") int itemId,
        @NotBlank(message = "Укажите инвентарный номер")
        @Size(max = 80, message = "Не более 80 символов") String inventoryNo
    ) {}

    public record Condition(@NotNull(message = "Укажите состояние") Boolean working) {}

    @GetMapping("/catalog")
    public List<Map<String, Object>> catalog(@RequestParam(required = false) OffsetDateTime starts,
                                           @RequestParam(required = false) OffsetDateTime ends) {
        return service.catalog(starts, ends);
    }

    @GetMapping("/inventory")
    public List<Map<String, Object>> assets() {
        return service.assets();
    }

    @GetMapping("/inventory/history/{item}")
    public List<Map<String, Object>> history(@PathVariable int item, @RequestParam(required = false) Integer asset) {
        return service.history(item, asset);
    }

    @PostMapping("/inventory/models")
    public Map<String, Integer> model(@Valid @RequestBody Model form) {
        return Map.of("id", service.model(form.model(), form.kind()));
    }

    @PostMapping("/inventory/stock/{item}")
    public void stock(@PathVariable int item, @Valid @RequestBody Stock form) {
        service.stock(item, form.previous(), form.quantity());
    }

    @PostMapping("/inventory/assets")
    public void add(@Valid @RequestBody Asset form) {
        service.add(form.itemId(), form.inventoryNo());
    }

    @PostMapping("/inventory/assets/{id}")
    public void change(@PathVariable int id, @Valid @RequestBody Condition form) {
        service.change(id, form.working());
    }
}
