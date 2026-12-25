package ru.itmo.office.inventory;

import java.time.OffsetDateTime;
import java.util.*;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ru.itmo.office.auth.*;
import ru.itmo.office.common.*;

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
        if (starts == null) {
            return inventory.catalog();
        }
        return inventory.onDates(starts, ends);
    }

    @Transactional(readOnly = true)
    public List<Map<String, Object>> assets() {
        Employee user = employees.current();
        Problem.require(user.keeper());
        return inventory.assets(user.officeId());
    }

    @Transactional(readOnly = true)
    public List<Map<String, Object>> history(int item, Integer asset) {
        Employee user = employees.current();
        Problem.require(user.keeper());
        return inventory.history(user.officeId(), item, asset);
    }

    private int office() {
        Employee user = employees.actor();
        Problem.require(user.keeper());
        events.publishEvent(new Changes.Saved());
        return user.officeId();
    }

    public int model(String model, String kind) {
        office();
        return inventory.addModel(model, kind);
    }

    public void stock(int item, int previous, int quantity) {
        if (!inventory.stock(office(), item, previous, quantity)) throw Problem.changed();
    }

    public void add(int item, String number) {
        inventory.add(office(), item, number);
    }

    public void change(int id, boolean working) {
        if (!inventory.change(office(), id, working)) throw Problem.changed();
    }
}
