package ru.itmo.office.common;

public class Problem extends RuntimeException {
    final int status;
    final String field;

    public Problem(int status, String message) {
        this(status, message, "");
    }

    public Problem(int status, String message, String field) {
        super(message);
        this.status = status;
        this.field = field;
    }

    public static Problem invalid(String field, String message) {
        return new Problem(400, message, field);
    }

    public static void require(boolean allowed) {
        if (!allowed) throw new Problem(403, "Недостаточно прав для этого действия");
    }

    public static Problem changed() {
        return new Problem(409, "Данные уже изменились. Обновите карточку.");
    }
}
