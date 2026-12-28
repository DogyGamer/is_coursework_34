package ru.itmo.office.inventory;

import java.time.OffsetDateTime;
import java.util.*;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ru.itmo.office.auth.*;
import ru.itmo.office.common.*;
import ru.itmo.office.inventory.InventoryController.*;

@Service
@Transactional
public class InventoryService {
    private final Employees employees;
    private final InventoryRepository inventory;
    private final ApplicationEventPublisher events;

    public InventoryService(Employees employees, InventoryRepository inventory, ApplicationEventPublisher events) {
        this.employees = employees;
        this.inventory = inventory;
        this.events = events;
    }

    @Transactional(readOnly = true)
    public List<Map<String, Object>> catalog(OffsetDateTime starts, OffsetDateTime ends) {
        Period.check(starts, ends);
        if (starts == null) return inventory.catalog();
        return inventory.onDates(starts, ends);
    }

    private int office(Employee user, Integer selected) {
        int id = selected == null ? user.officeId() : selected;
        boolean allowed = inventory.offices(user.id()).stream().anyMatch(o -> o.get("id").equals(id));
        Problem.require(allowed);
        return id;
    }

    private int editOffice(Integer selected) {
        int id = office(employees.actor(), selected);
        events.publishEvent(new Changes.Saved());
        return id;
    }

    @Transactional(readOnly = true)
    public List<Map<String, Object>> assets(Integer selected, boolean archived) {
        Employee viewer = employees.current();
        return inventory.assets(office(viewer, selected), archived, viewer);
    }

    @Transactional(readOnly = true)
    public List<Map<String, Object>> offices() {
        Employee user = employees.current();
        Problem.require(user.keeper() || user.admin() || user.manager());
        return inventory.offices(user.id());
    }

    @Transactional(readOnly = true)
    public List<Map<String, Object>> models() {
        Employee user = employees.current();
        Problem.require(user.keeper() || user.admin() || user.leadsOffice());
        return inventory.models();
    }

    @Transactional(readOnly = true)
    public List<Map<String, Object>> history(Integer selected, int item, Integer asset) {
        return inventory.history(office(employees.current(), selected), item, asset);
    }

    public int model(Integer selected, Model form) {
        int office = editOffice(selected);
        int id = inventory.addModel(form.model(), form.kind());
        if (form.kind().equals("device")) {
            inventory.addStock(office, id, form.quantity() == null ? 0 : form.quantity());
        } else if (form.quantity() != null) {
            throw Problem.invalid("quantity", "Укажите инвентарные номера");
        }
        return id;
    }

    public void label(int item, Label form) {
        Problem.require(employees.actor().admin());
        if (form.assetId() != null && form.label().length() > 80) {
            throw Problem.invalid("label", "Не более 80 символов в номере");
        }
        if (form.original().equals(form.label())) throw Problem.invalid("label", "Укажите новое значение");
        inventory.label(item, form);
        events.publishEvent(new Changes.Saved());
    }

    public void addStock(int selected, InitialStock form) {
        int office = editOffice(selected);
        if (!inventory.hasModel(form.itemId(), "device")) {
            throw Problem.invalid("itemId", "Выберите модель устройства");
        }
        if (!inventory.addStock(office, form.itemId(), form.quantity())) {
            throw new Problem(409, "Устройство уже есть в этом офисе. Измените остаток в строке модели.");
        }
    }

    public void stock(Integer selected, int item, int previous, int quantity) {
        if (!inventory.changeStock(editOffice(selected), item, previous, quantity)) {
            throw new Problem(409, "Остаток изменился. Откройте строку устройства заново.");
        }
    }

    public void add(Integer selected, Asset form) {
        int office = editOffice(selected);
        Integer item = form.itemId();
        if (item == null) {
            if (form.model() == null || form.model().isBlank()) throw Problem.invalid("model", "Укажите модель");
            item = inventory.addModel(form.model(), "equipment");
        } else if (form.model() != null || !inventory.hasModel(item, "equipment")) {
            throw Problem.invalid("itemId", "Выберите одну модель оборудования");
        }
        List<String> numbers = form.inventoryNo().lines().map(String::strip).filter(s -> !s.isEmpty()).toList();
        if (numbers.isEmpty() || numbers.size() > 100) {
            throw Problem.invalid("inventoryNo", "Укажите от 1 до 100 номеров");
        }
        for (String number : numbers) {
            if (number.length() > 80) throw Problem.invalid("inventoryNo", "Не более 80 символов в номере");
            inventory.add(office, item, number);
        }
    }

    public void change(Integer selected, int id, Condition form) {
        if (!inventory.change(editOffice(selected), id, form.working(), form.version())) throw Problem.changed();
    }

    public void archive(Integer selected, int id, Archive form) {
        inventory.archive(editOffice(selected), id, form);
    }

    public void restore(Integer selected, int id, int version, boolean working) {
        if (!inventory.restore(editOffice(selected), id, version, working)) throw Problem.changed();
    }
}
