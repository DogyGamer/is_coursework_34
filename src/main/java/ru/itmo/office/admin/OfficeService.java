package ru.itmo.office.admin;

import java.util.Map;
import java.util.Objects;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Isolation;
import org.springframework.transaction.annotation.Transactional;
import ru.itmo.office.admin.AccountController.Create;
import ru.itmo.office.admin.AccountController.Profile;
import ru.itmo.office.admin.AccountRepository.Account;
import ru.itmo.office.admin.OfficeController.*;
import ru.itmo.office.common.Problem;

@Service
@Transactional
public class OfficeService {
    private final OfficeRepository offices;
    private final AccountRepository accounts;
    private final AccountService users;

    public OfficeService(OfficeRepository offices, AccountRepository accounts, AccountService users) {
        this.offices = offices;
        this.accounts = accounts;
        this.users = users;
    }

    @Transactional(readOnly = true, isolation = Isolation.REPEATABLE_READ)
    public Map<String,Object> directory() {
        return Map.of("offices", offices.offices(), "contacts", offices.contacts());
    }

    private Account manager(Map<Integer, Account> people, int id) {
        var person = people.get(id);
        if (person == null || !person.enabled()) {
            throw Problem.invalid("managerId", "Выберите действующего руководителя");
        }
        if (person.keeper()) throw Problem.invalid("managerId", "Сначала передайте выдачу другому сотруднику");
        return person;
    }

    private Account keeper(Map<Integer, Account> people, int office, int id, String field) {
        var person = people.get(id);
        if (person == null || !person.enabled() || person.officeId() != office
                || person.manager()) {
            throw Problem.invalid(field, "Выберите действующего сотрудника этого офиса");
        }
        return person;
    }

    public int create(NewOffice form) {
        Problem.require(users.lockDirectory().admin());
        if ((form.transfer()==null) == (form.keeper()==null)) {
            throw Problem.invalid("keeperId", "Выберите или создайте одного ответственного");
        }
        var people = users.people();
        var manager = manager(people, form.managerId());
        int office = offices.create(form.name(), manager.id());
        int keeper;
        if (form.transfer()!=null) {
            var member = form.transfer();
            var person = users.checkVersion(people, member.id(), member.version());
            if (!person.enabled() || person.id()==manager.id() || person.manager()) {
                throw Problem.invalid("keeperId", "Выберите сотрудника для перевода");
            }
            if (person.keeper()) throw new Problem(409, "Сначала замените сотрудника в прежнем офисе");
            keeper = person.id();
            accounts.edit(keeper, new Profile(person.name(), office));
        } else {
            var person = form.keeper();
            var profile = new Profile(person.fullName(), office);
            keeper = users.register(new Create(person.login(), person.password(), profile, null, null), people.values());
        }
        offices.firstKeeper(office, keeper);
        accounts.refreshStaff();
        users.saved(keeper, "Открыт офис «" + form.name() + "». Руководитель — " + manager.login()
            + ". Назначен ответственный за выдачу");
        return office;
    }

    public void edit(int id, int version, Edit form) {
        var actor = users.lockDirectory();
        var old = offices.office(id);
        // В своём офисе руководитель может передать выдачу и назначить заместителя.
        if (!actor.admin()) {
            Problem.require(actor.id()==old.managerId() && form.name().equals(old.name())
                && old.managerId()==form.managerId());
        }
        if (old.version()!=version) throw Problem.changed();
        if (old.name().equals(form.name()) && old.managerId()==form.managerId()
                && old.keeperId()==form.keeperId() && Objects.equals(old.deputyId(), form.deputyId())) {
            throw new Problem(400, "Нет изменений");
        }
        if (form.managerId().equals(form.keeperId()) || form.managerId().equals(form.deputyId())) {
            throw Problem.invalid("keeperId", "Руководитель и ответственный должны быть разными сотрудниками");
        }
        if (form.keeperId().equals(form.deputyId())) {
            throw Problem.invalid("deputyId", "Выберите другого сотрудника");
        }
        var people = users.people();
        var manager = manager(people, form.managerId());
        var keeper = keeper(people, id, form.keeperId(), "keeperId");
        var deputy = form.deputyId()==null ? null : keeper(people, id, form.deputyId(), "deputyId");
        if (!actor.admin()) {
            Problem.require(Objects.equals(keeper.managerId(), actor.id()));
            if (deputy != null) Problem.require(Objects.equals(deputy.managerId(), actor.id()));
        }
        offices.edit(old, form.name(), manager.id(), keeper.id(), form.deputyId());
        accounts.refreshStaff();
        String action = "Офис «" + form.name() + "». Руководитель — " + manager.login()
            + ", ответственный — " + keeper.login()
            + ", заместитель — " + (deputy==null ? "нет" : deputy.login());
        users.saved(old.managerId()!=manager.id() ? manager.id() : keeper.id(), action);
    }
}
