package ru.itmo.office.requests;

import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import ru.itmo.office.common.Problem;

import java.util.List;

@Repository
public class Operations {
    private final JdbcTemplate db;

    public Operations(JdbcTemplate db) {
        this.db = db;
    }

    // Два NULL у tstzrange означают неограниченный диапазон. Для бессрочной выдачи нужен SQL NULL.
    private static final String PERIOD = "CASE WHEN ?::timestamptz IS NULL THEN NULL ELSE tstzrange(?, ?) END";

    public int submit(Forms.Request form) {
        if (form.token() == null) {
            throw Problem.invalid("token", "Откройте форму заявки заново");
        }
        int inserted = db.update("""
            INSERT INTO cp_submission(employee_id, token) VALUES(cp_actor(), ?)
            ON CONFLICT DO NOTHING
            """, form.token());
        if (inserted == 0) {
            var existing = db.queryForList("""
                SELECT r.id FROM cp_submission s JOIN cp_request r ON r.id=s.request_id
                WHERE s.employee_id=cp_actor() AND s.token=? AND r.item_id=? AND r.quantity=?
                AND r.reason=? AND r.period IS NOT DISTINCT FROM
                """ + PERIOD, Integer.class, form.token(), form.itemId(), form.quantity(),
                    form.reason(), form.starts(), form.starts(), form.ends());
            if (existing.isEmpty()) {
                throw new Problem(409, "Заявка уже отправлена с другими данными. Проверьте список.");
            }
            return existing.get(0);
        }
        int id = db.queryForObject("SELECT cp_submit(?, ?, ?, " + PERIOD + ")", Integer.class,
                form.itemId(), form.quantity(), form.reason(), form.starts(), form.starts(), form.ends());
        db.update("UPDATE cp_submission SET request_id=? WHERE employee_id=cp_actor() AND token=?", id, form.token());
        return id;
    }

    public void edit(int id, int revision, Forms.Request form) {
        db.update("CALL cp_edit(?, ?, ?, ?, ?, " + PERIOD + ")", id, revision,
                form.itemId(), form.quantity(), form.reason(), form.starts(), form.starts(), form.ends());
    }

    public void cancel(int id) {
        db.update("CALL cp_cancel(?)", id);
    }

    public void revise(int id, int revision, Forms.Revision form) {
        var request = form.request();
        db.update("CALL cp_revise(?, ?, ?, ?, ?, " + PERIOD + ", ?)", id, revision, request.itemId(),
                request.quantity(), request.reason(), request.starts(), request.starts(), request.ends(), form.note());
    }

    public void correct(int id, Forms.Correction form) {
        db.update("CALL cp_correct(?, ?, ?::int, ?, ?::boolean, ?::boolean, ?::boolean)",
                id, form.action(), form.asset(), form.reason(), form.numberChecked(), form.complete(), form.working());
    }

    public void decide(int id, int revision, Forms.Decision form) {
        db.update("CALL cp_decide(?, ?, ?, ?)", id, revision, form.approved(), clean(form.comment()));
    }

    public void waitForStock(int id, String reason) {
        db.update("CALL cp_wait(?, ?)", id, reason);
    }

    public void book(int id, int asset, Integer replace) {
        db.update("CALL cp_book(?, ?, ?)", id, asset, replace);
    }

    public void give(int id, String act, List<Integer> assets) {
        db.update("CALL cp_give(?, ?, ?::int[])", id, act, assets.toArray(Integer[]::new));
    }

    public void confirm(int id, Forms.Receipt form) {
        db.update("CALL cp_confirm(?, ?, ?)", id, clean(form.problem()), clean(form.ticket()));
    }

    public void notifyReturn(int id, int asset) {
        db.update("CALL cp_notify_return(?, ?)", id, asset);
    }

    public void accept(int id, String inventoryNo, Forms.Return form) {
        db.update("CALL cp_accept(?, ?, ?, ?, ?)", id, inventoryNo,
                form.complete(), form.working(), clean(form.note()));
    }

    private String clean(String value) {
        return value == null || value.isBlank() ? null : value;
    }
}
