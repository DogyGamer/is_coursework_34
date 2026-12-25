package ru.itmo.office.common;

import org.springframework.boot.jackson.JacksonComponent;
import tools.jackson.core.JsonParser;
import tools.jackson.core.JsonToken;
import tools.jackson.databind.DeserializationContext;
import tools.jackson.databind.ValueDeserializer;

// Обрабатываем текст до @NotBlank и @Size. Вход по паролю не использует JSON.
@JacksonComponent
public class FormText extends ValueDeserializer<String> {
    @Override
    public String deserialize(JsonParser input, DeserializationContext context) {
        if (!input.hasToken(JsonToken.VALUE_STRING)) {
            return context.reportInputMismatch(String.class, "Ожидается текст");
        }
        String text = input.getString();
        if (text.indexOf('\0') >= 0) {
            return context.reportInputMismatch(String.class, "Недопустимый символ");
        }
        return text.replace('\u00a0', ' ').replace('\u202f', ' ').replace('\u2007', ' ').strip();
    }
}
