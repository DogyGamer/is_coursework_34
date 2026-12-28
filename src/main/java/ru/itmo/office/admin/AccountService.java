package ru.itmo.office.admin;

import java.nio.charset.StandardCharsets;
import java.util.*;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import ru.itmo.office.admin.AccountController.*;
import ru.itmo.office.admin.AccountRepository.Account;
import ru.itmo.office.auth.Employee;
import ru.itmo.office.auth.Employees;
import ru.itmo.office.common.Changes;
import ru.itmo.office.common.FormText;
import ru.itmo.office.common.Problem;

@Service
@Transactional
public class AccountService {
    private final Employees employees;
    private final AccountRepository accounts;
    private final OfficeRepository offices;
    private final BCryptPasswordEncoder passwords;
    private final ApplicationEventPublisher events;

    public AccountService(Employees employees, AccountRepository accounts, OfficeRepository offices,
                          BCryptPasswordEncoder passwords, ApplicationEventPublisher events) {
        this.employees = employees;
        this.accounts = accounts;
        this.offices = offices;
        this.passwords = passwords;
        this.events = events;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Map<String,Object> contact(String login) {
        return accounts.contact(login, employees.current());
    }

    private boolean editable(Employee user, Account person) {
        if (user.admin()) return true;
        if (person.admin() || person.managerId() == null) return false;
        return person.managerId() == user.id() && !person.manager() && !person.keeper();
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Map<String, Object> directory() {
        Employee user = employees.current();
        Problem.require(user.admin() || user.manager());
        var available = offices.offices().stream()
            .filter(o -> user.admin() || o.managerId()==user.id()).toList();
        var people = accounts.employees();
        long admins = user.admin() ? people.stream().filter(p -> p.enabled() && p.admin()).count() : 0;
        var visible = people.stream()
            .filter(p -> user.admin() || Objects.equals(p.managerId(), user.id())).toList();
        var editable = visible.stream().filter(p -> editable(user, p)).map(Account::id).toList();
        var contacts = offices.contacts().stream()
            .filter(p -> user.admin() || p.get("id").equals(user.id()) || p.get("managerId") == null
                || Objects.equals(p.get("managerId"), user.id())).toList();
        return Map.of("people", visible, "offices", available, "contacts", contacts,
            "editable", editable, "admin", user.admin(),
            "currentId", user.id(), "adminCount", admins);
    }

    private String hash(String password) {
        if (FormText.blank(password) || password.codePointCount(0, password.length()) < 8) {
            throw Problem.invalid("password", "Введите не менее 8 символов");
        }
        if (password.getBytes(StandardCharsets.UTF_8).length > 72) {
            throw Problem.invalid("password", "Сократите пароль до 72 байт. Русская буква занимает два байта.");
        }
        return passwords.encode(password);
    }

    Employee lockDirectory() {
        accounts.lockDirectory();
        Employee actor = employees.current();
        Problem.require(actor.manager() || actor.admin());
        return actor;
    }

    Map<Integer, Account> people() {
        Map<Integer, Account> people = new HashMap<>();
        for (Account person : accounts.employees()) people.put(person.id(), person);
        return people;
    }

    private OfficeRepository.Office target(Employee actor, int id) {
        var office = offices.office(id);
        Problem.require(actor.admin() || office.managerId()==actor.id());
        return office;
    }

    Account checkVersion(Map<Integer, Account> people, int id, int version) {
        Account person = people.get(id);
        if (person == null) throw new Problem(404, "Сотрудник не найден");
        if (person.version() != version) throw Problem.changed();
        return person;
    }

    void saved(int id, String action) {
        accounts.log(id, employees.login(), action);
        events.publishEvent(new Changes.Saved());
    }

    int register(Create form, Collection<Account> people) {
        String login = form.login().toLowerCase(Locale.ROOT);
        if (people.stream().anyMatch(a -> a.login().equalsIgnoreCase(login))) {
            throw Problem.invalid("login", "Этот логин уже занят");
        }
        String hash = hash(form.password());
        int id = accounts.create(login, form.profile());
        accounts.setPassword(id, hash);
        saved(id, "Создана учётная запись");
        return id;
    }

    public int create(Create form) {
        Employee actor = lockDirectory();
        var office = target(actor, form.profile().officeId());
        String role = form.role()==null ? "employee" : form.role();
        if (role.equals("employee")) return register(form, accounts.employees());
        if (!Set.of("keeper", "manager", "deputy").contains(role)) {
            throw Problem.invalid("role", "Выберите роль сотрудника");
        }
        if (role.equals("manager")) Problem.require(actor.admin());

        // Назначение относится к офису. При замене прежний сотрудник теряет роль.
        if (!Objects.equals(form.officeVersion(), office.version())) throw Problem.changed();
        int id = register(form, accounts.employees());
        switch (role) {
            case "manager" -> {
                offices.edit(office, office.name(), id, office.keeperId(), office.deputyId());
                saved(id, "Назначен руководителем офиса «" + office.name() + "»");
            }
            case "keeper" -> {
                offices.edit(office, office.name(), office.managerId(), id, office.deputyId());
                saved(id, "Назначен ответственным за выдачу в офисе «" + office.name() + "»");
            }
            case "deputy" -> {
                offices.edit(office, office.name(), office.managerId(), office.keeperId(), id);
                saved(id, "Назначен заместителем ответственного в офисе «" + office.name() + "»");
            }
        }
        accounts.refreshStaff();
        return id;
    }

    public void edit(int id, int version, Profile profile) {
        Employee actor = lockDirectory();
        Account old = checkVersion(people(), id, version);
        Problem.require(editable(actor, old));
        if (old.version() == 0) throw new Problem(409, "Сначала задайте пароль");
        if (profile.officeId() != old.officeId()) Problem.require(actor.admin());
        var target = target(actor, profile.officeId());
        boolean moved = old.officeId() != target.id();
        if (!moved && old.name().equals(profile.name())) throw new Problem(400, "Нет изменений");
        accounts.edit(id, profile);
        if (moved) accounts.refreshStaff();
        saved(id, moved ? "Перевод в офис «" + target.name() + "»" : "Изменено ФИО");
    }

    public void transfer(Transfer form) {
        Employee actor = lockDirectory();
        Problem.require(actor.admin());
        var people = people();
        var target = target(actor, form.officeId());
        Set<Integer> selected = new HashSet<>();
        for (Member member : form.members()) {
            Account person = checkVersion(people, member.id(), member.version());
            Problem.require(editable(actor, person));
            if (!selected.add(person.id())) throw new Problem(400, "Сотрудник выбран дважды");
            if (person.officeId() == target.id()) throw new Problem(400, "Сотрудник уже в этом офисе");
            accounts.edit(person.id(), new Profile(person.name(), target.id()));
            accounts.log(person.id(), actor.login(), "Перевод в офис «" + target.name() + "»");
        }
        accounts.refreshStaff();
        events.publishEvent(new Changes.Saved());
    }

    public void password(int id, int version, String password) {
        String hash = hash(password);
        Problem.require(lockDirectory().admin());
        Account current = checkVersion(people(), id, version);
        accounts.setPassword(id, hash);
        saved(id, current.version() == 0 ? "Создана учётная запись" : "Сменён пароль");
    }

    public void admin(int id, int version, boolean admin) {
        // Проверка и запись идут под одной блокировкой, включая отзыв прав у себя.
        Problem.require(lockDirectory().admin());
        var people = people();
        Account current = checkVersion(people, id, version);
        if (!current.enabled()) throw new Problem(409, "Сначала восстановите доступ сотрудника");
        if (current.admin() == admin) throw Problem.changed();
        if (!admin && people.values().stream().noneMatch(p -> p.id() != id && p.enabled() && p.admin())) {
            throw new Problem(409, "Сначала назначьте другого администратора");
        }
        accounts.setAdmin(id, admin);
        saved(id, admin ? "Предоставлены права администратора" : "Сняты права администратора");
    }

    public void access(int id, int version, boolean enabled) {
        Employee actor = lockDirectory();
        Account current = checkVersion(people(), id, version);
        Problem.require(editable(actor, current));
        if (current.version() == 0) throw new Problem(409, "Сначала задайте пароль");
        if (current.enabled() == enabled) throw Problem.changed();
        if (!enabled) {
            if (current.id() == actor.id()) throw new Problem(409, "Нельзя заблокировать свой доступ");
            if (current.admin()) throw new Problem(409, "Сначала снимите права администратора");
            if (current.managerId() == null) throw new Problem(409, "Нельзя заблокировать директора");
            if (current.manager()) throw new Problem(409, "Сначала замените руководителя в настройках офиса");
            if (current.keeper()) throw new Problem(409, "Сначала смените назначение в настройках офиса");
        }
        accounts.setEnabled(id, enabled);
        saved(id, enabled ? "Доступ восстановлен" : "Доступ заблокирован");
    }
}
