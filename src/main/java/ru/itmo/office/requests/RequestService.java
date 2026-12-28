package ru.itmo.office.requests;

import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.core.io.FileSystemResource;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.multipart.MultipartFile;
import ru.itmo.office.auth.Employee;
import ru.itmo.office.auth.Employees;
import ru.itmo.office.common.Changes;
import ru.itmo.office.common.Period;
import ru.itmo.office.common.Problem;

@Service
@Transactional(rollbackFor = Exception.class)
public class RequestService {
    private final Employees employees;
    private final RequestRepository requests;
    private final Operations operations;
    private final ActStore acts;
    private final DashboardRepository dashboard;
    private final ApplicationEventPublisher events;

    public RequestService(Employees employees, RequestRepository requests, Operations operations,
                          ActStore acts, DashboardRepository dashboard, ApplicationEventPublisher events) {
        this.employees = employees;
        this.requests = requests;
        this.operations = operations;
        this.acts = acts;
        this.dashboard = dashboard;
        this.events = events;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Map<String, Object> dashboard(int days) {
        Employee manager = employees.current();
        Problem.require(manager.manager());
        if (days != 7 && days != 30 && days != 90) {
            throw Problem.invalid("days", "Выберите 7, 30 или 90 дней");
        }
        return dashboard.overview(manager, days);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Map<String, Object> page(String scope, String filter, String search, int page) {
        if (page < 0) {
            throw Problem.invalid("page", "Номер страницы не может быть отрицательным");
        }
        return requests.page(employees.current(), scope, filter, search, page);
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Map<String, Object> detail(int id) {
        Employee user = employees.current();
        var card = requests.card(id, user);
        boolean expired = Boolean.TRUE.equals(card.get("expired"));
        boolean owner = card.get("employee_id").equals(user.id());
        boolean manager = Objects.equals(card.get("current_manager_id"), user.id());
        if (expired && !owner && !manager && !user.admin() && !user.director()) {
            throw new Problem(410, "Срок заявки истёк");
        }
        String path = (String) card.remove("act_path");
        card.put("act", canReadAct(card, user) && acts.exists(path));
        card.put("version", requests.version(id));
        card.put("history", requests.history(id));
        card.put("bookings", requests.bookings(id));
        card.put("loans", requests.loans(id));
        if (Boolean.TRUE.equals(card.get("can_issue")) && !expired && "equipment".equals(card.get("kind")) && readyForIssue(card)) {
            card.put("choices", requests.choices(id, user.officeId()));
        }
        return card;
    }

    @Transactional(readOnly = true)
    public FileSystemResource act(int id) {
        Employee user = employees.current();
        var card = requests.card(id, user);
        Problem.require(canReadAct(card, user));
        return acts.open((String) card.get("act_path"));
    }

    private boolean canReadAct(Map<String, Object> card, Employee user) {
        boolean recipient = card.get("employee_id").equals(user.id());
        boolean issuer = user.keeper() && Objects.equals(card.get("source_id"), user.officeId());
        return recipient || issuer;
    }

    private boolean readyForIssue(Map<String, Object> card) {
        Object status = card.get("status");
        return "approved".equals(status) || "waiting".equals(status);
    }

    private void checkDeadline(Map<String, Object> card) {
        if (Boolean.TRUE.equals(card.get("expired"))) {
            throw new Problem(409, "Срок заявки истёк");
        }
    }

    // revision растёт при правке текста заявки. version учитывает ещё бронь, выдачу и возврат.
    private Map<String, Object> lock(int id, long version, Employee user) {
        requests.lock(id);
        var card = requests.card(id, user);
        if (requests.version(id) != version) {
            throw Problem.changed();
        }
        // Changes отправит уведомление только после успешного COMMIT.
        events.publishEvent(new Changes.Saved());
        return card;
    }

    private Map<String, Object> ownRequest(int id, long version) {
        Employee user = employees.actor();
        var card = lock(id, version, user);
        Problem.require(card.get("employee_id").equals(user.id()));
        return card;
    }

    private Map<String, Object> requestForIssue(int id, long version) {
        Employee user = employees.actor();
        Problem.require(user.keeper());
        var card = lock(id, version, user);
        checkDeadline(card);
        if (Boolean.TRUE.equals(card.get("blocked"))) throw new Problem(409, "Учётная запись получателя заблокирована");
        if (!readyForIssue(card)) {
            throw Problem.changed();
        }
        if (Boolean.TRUE.equals(card.get("retired"))) throw new Problem(409, "Все экземпляры модели в архиве");
        Problem.require(Boolean.TRUE.equals(card.get("can_issue")));
        return card;
    }

    public int submit(Forms.Request form) {
        employees.actor();
        Period.check(form.starts(), form.ends());
        int id = operations.submit(form);
        events.publishEvent(new Changes.Saved());
        return id;
    }

    public void edit(int id, long version, Forms.Request form) {
        var card = ownRequest(id, version);
        Period.check(form.starts(), form.ends());
        operations.edit(id, (int) card.get("revision"), form);
    }

    public void cancel(int id, long version) {
        ownRequest(id, version);
        operations.cancel(id);
    }

    public void revise(int id, long version, Forms.Revision form) {
        Employee admin = employees.actor();
        Problem.require(admin.admin());
        var card = lock(id, version, admin);
        Period.check(form.request().starts(), form.request().ends());
        operations.revise(id, (int) card.get("revision"), form);
    }

    public void correct(int id, long version, Forms.Correction form) {
        Employee admin = employees.actor();
        Problem.require(admin.admin());
        lock(id, version, admin);
        if (form.action().equals("return") || form.action().equals("void")) {
            if (!Boolean.TRUE.equals(form.numberChecked())) {
                throw Problem.invalid("numberChecked", "Подтвердите совпадение инвентарного номера");
            }
            if (form.complete() == null) throw Problem.invalid("complete", "Проверьте комплектность");
            if (form.working() == null) throw Problem.invalid("working", "Проверьте исправность");
        }
        operations.correct(id, form);
    }

    public void decide(int id, long version, Forms.Decision form) {
        Employee user = employees.actor();
        var card = lock(id, version, user);
        Problem.require(Objects.equals(card.get("current_manager_id"), user.id()));
        checkDeadline(card);
        if (form.approved() && Boolean.TRUE.equals(card.get("blocked"))) {
            throw new Problem(409, "Учётная запись сотрудника заблокирована");
        }
        if (form.approved() && Boolean.TRUE.equals(card.get("retired"))) {
            throw new Problem(409, "Все экземпляры модели в архиве. Сотрудник может изменить заявку");
        }
        if (!form.approved() && (form.comment() == null || form.comment().isBlank())) {
            throw Problem.invalid("comment", "Укажите причину отказа");
        }
        operations.decide(id, (int) card.get("revision"), form);
    }

    public void waitForStock(int id, long version, Forms.Wait form) {
        var card = requestForIssue(id, version);
        if (Boolean.TRUE.equals(card.get("reserved"))) {
            throw new Problem(409, "По заявке уже есть действующая бронь");
        }
        operations.waitForStock(id, form.reason());
    }

    private void checkAssets(List<Integer> assets) {
        var seen = new HashSet<Integer>();
        for (Integer asset : assets) {
            if (asset == null || asset <= 0) {
                throw Problem.invalid("assets", "Выберите экземпляр из списка");
            }
            if (!seen.add(asset)) {
                throw Problem.invalid("assets", "Один номер выбран дважды");
            }
        }
    }

    public void book(int id, long version, Forms.Booking form) {
        requestForIssue(id, version);
        checkAssets(form.assets());
        if (form.replace() != null && form.assets().size() != 1) {
            throw Problem.invalid("assets", "Выберите один экземпляр на замену");
        }
        if (form.replace() != null && form.assets().contains(form.replace())) {
            throw Problem.invalid("assets", "Выберите другой экземпляр на замену");
        }
        // Во всех сеансах блокируем несколько экземпляров в одном порядке.
        var assets = new ArrayList<>(form.assets());
        Collections.sort(assets);
        for (int asset : assets) {
            operations.book(id, asset, form.replace());
        }
    }

    public void give(int id, long version, List<Integer> assets, MultipartFile act) throws IOException {
        var card = requestForIssue(id, version);
        if (!Boolean.TRUE.equals(card.get("in_period"))) {
            throw new Problem(409, "Срок выдачи ещё не наступил");
        }
        checkAssets(assets);
        String path = null;
        if ("equipment".equals(card.get("kind"))) {
            if (assets.size() != (int) card.get("quantity")) {
                throw Problem.invalid("assets", "Количество экземпляров не совпадает с заявкой");
            }
            path = acts.save(act);
        } else if (act != null || !assets.isEmpty()) {
            throw Problem.invalid("assets", "Для устройства не нужны акт и инвентарные номера");
        }
        operations.give(id, path, assets);
    }

    public void confirm(int id, long version, Forms.Receipt form) {
        var card = ownRequest(id, version);
        if (Boolean.TRUE.equals(card.get("voided"))) throw new Problem(409, "Выдача аннулирована");
        if ("equipment".equals(card.get("kind")) && "issued".equals(card.get("status"))
                && !Boolean.TRUE.equals(card.get("on_loan"))) {
            throw new Problem(409, "Все экземпляры по этой выдаче уже вернули");
        }
        if (card.get("received_at") != null) throw new Problem(409, "Получение уже отмечено");
        boolean hasProblem = form.problem() != null || form.ticket() != null;
        if (hasProblem && (form.problem() == null || form.problem().isBlank())) {
            throw Problem.invalid("problem", "Опишите проблему");
        }
        operations.confirm(id, form);
    }

    public void notifyReturn(int id, long version, int asset) {
        var card = ownRequest(id, version);
        if (card.get("received_at") == null) {
            throw new Problem(409, "Сначала подтвердите получение или сообщите о проблеме");
        }
        operations.notifyReturn(id, asset);
    }

    public void accept(int id, long version, int asset, Forms.Return form) {
        Employee user = employees.actor();
        var card = lock(id, version, user);
        Problem.require(user.keeper() && Objects.equals(card.get("source_id"), user.officeId()));
        if (card.get("received_at") == null) {
            throw new Problem(409, "Сотрудник ещё не подтвердил получение");
        }
        for (var loan : requests.loans(id)) {
            if (!loan.get("asset_id").equals(asset)) continue;
            if (loan.get("returned_at") != null) {
                throw new Problem(409, "Этот экземпляр уже вернули");
            }
            if (loan.get("requested_at") == null) {
                throw new Problem(409, "Сотрудник ещё не запросил возврат этого экземпляра");
            }
            operations.accept(id, (String) loan.get("inventory_no"), form);
            return;
        }
        throw new Problem(409, "В выдаче нет такого экземпляра");
    }
}
