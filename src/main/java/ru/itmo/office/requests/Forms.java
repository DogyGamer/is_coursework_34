package ru.itmo.office.requests;

import java.time.OffsetDateTime;
import java.util.List;
import java.util.UUID;
import jakarta.validation.constraints.*;

public class Forms {
    public record Request(
        @Positive(message = "Выберите модель") int itemId,
        @Positive(message = "Количество должно быть больше нуля") int quantity,
        @NotBlank(message = "Укажите причину")
        @Size(max = 2000, message = "Не более 2000 символов") String reason,
        OffsetDateTime starts,
        OffsetDateTime ends,
        UUID token
    ) {}

    public record Decision(
        @NotNull(message = "Выберите решение") Boolean approved,
        @Size(max = 2000, message = "Не более 2000 символов") String comment
    ) {}

    public record Wait(
        @NotBlank(message = "Укажите причину ожидания")
        @Size(max = 2000, message = "Не более 2000 символов") String reason
    ) {}

    public record Booking(
        @NotEmpty(message = "Выберите экземпляры") List<Integer> assets,
        @Positive(message = "Выберите заменяемый экземпляр") Integer replace
    ) {}

    public record Receipt(
        @Size(max = 2000, message = "Не более 2000 символов") String problem,
        @Size(max = 100, message = "Не более 100 символов") String ticket
    ) {}

    public record Return(
        @NotBlank(message = "Сверьте номер на корпусе")
        @Size(max = 80, message = "Не более 80 символов") String inventoryNo,
        @NotNull(message = "Проверьте комплектность") Boolean complete,
        @NotNull(message = "Проверьте исправность") Boolean working,
        @Size(max = 2000, message = "Не более 2000 символов") String note
    ) {}
}
