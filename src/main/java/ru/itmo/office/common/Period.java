package ru.itmo.office.common;

import java.time.OffsetDateTime;

public final class Period {
    private Period() {}

    // Можно выдать оборудование сразу, если период уже начался.
    public static void check(OffsetDateTime starts, OffsetDateTime ends) {
        if (starts == null && ends == null) {
            return;
        }
        if (starts == null) {
            throw Problem.invalid("starts", "Укажите начало периода");
        }
        if (ends == null) {
            throw Problem.invalid("ends", "Укажите окончание периода");
        }
        checkYear(starts, "starts");
        checkYear(ends, "ends");
        if (!ends.isAfter(starts)) {
            throw Problem.invalid("ends", "Окончание должно быть позже начала");
        }
        if (!ends.isAfter(OffsetDateTime.now())) {
            throw Problem.invalid("ends", "Указанный период уже закончился");
        }
    }

    private static void checkYear(OffsetDateTime date, String field) {
        if (date.getYear() < 1 || date.getYear() > 9999) {
            throw Problem.invalid(field, "Укажите год от 1 до 9999");
        }
    }
}
