package ru.itmo.office.common;

import java.time.OffsetDateTime;

public final class Period {
    private static final int MIN_MINUTES = 15;

    private Period() {}

    // Можно выдать оборудование сразу, если период уже начался.
    public static void check(OffsetDateTime starts, OffsetDateTime ends) {
        if (starts == null && ends == null) {
            return;
        }
        if (starts == null) {
            throw Problem.invalid("starts", "Укажите дату и время начала");
        }
        if (ends == null) {
            throw Problem.invalid("ends", "Укажите дату и время окончания");
        }
        checkYear(starts, "starts");
        checkYear(ends, "ends");
        if (!ends.isAfter(starts)) {
            throw Problem.invalid("ends", "Окончание должно быть позже начала");
        }
        if (!ends.isAfter(OffsetDateTime.now())) {
            throw Problem.invalid("ends", "Указанный период уже закончился");
        }
        if (ends.isBefore(starts.plusMinutes(MIN_MINUTES))) {
            throw Problem.invalid("ends", "Нельзя выдать оборудование меньше чем на " + MIN_MINUTES + " минут");
        }
    }

    private static void checkYear(OffsetDateTime date, String field) {
        if (date.getYear() < 1 || date.getYear() > 9999) {
            throw Problem.invalid(field, "Укажите год от 1 до 9999");
        }
    }
}
