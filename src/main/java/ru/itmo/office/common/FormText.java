package ru.itmo.office.common;

import java.text.Normalizer;
import org.springframework.boot.jackson.JacksonComponent;
import tools.jackson.core.JsonParser;
import tools.jackson.core.JsonToken;
import tools.jackson.databind.DeserializationContext;
import tools.jackson.databind.ValueDeserializer;

// Обрабатываем текст до @NotBlank и @Size. Пароль остаётся в исходном виде.
@JacksonComponent
public class FormText extends ValueDeserializer<String> {
    public static boolean blank(String text) {
        return text == null || text.codePoints().allMatch(c ->
            Character.isWhitespace(c) || Character.isSpaceChar(c)
                || Character.getType(c) == Character.FORMAT || Character.isISOControl(c));
    }

    public static String normalize(String text) {
        return Normalizer.normalize(text, Normalizer.Form.NFC)
            .replace('\u00a0', ' ').replace('\u202f', ' ').replace('\u2007', ' ')
            .replace("\r\n", "\n").replace('\r', '\n').replace('\u2028', '\n').replace('\u2029', '\n').strip();
    }

    // «№ 005» — номер заявки, а «№П-005» может быть инвентарным номером.
    public static String requestNumber(String term) {
        if (!term.startsWith("№") && !term.startsWith("#")) return null;
        String digits = term.substring(1).strip();
        if (!digits.matches("[0-9]+")) return null;
        return digits.replaceFirst("^0+(?=[0-9])", "");
    }

    @Override
    public String deserialize(JsonParser input, DeserializationContext context) {
        if (!input.hasToken(JsonToken.VALUE_STRING)) {
            return context.reportInputMismatch(String.class, "Ожидается текст");
        }
        String text = input.getString();
        String field = input.currentName();
        if (text.indexOf('\0') >= 0) {
            return context.reportInputMismatch(String.class, "Недопустимый символ");
        }
        if ("password".equals(field)) return text;
        if (blank(text)) return "";

        text = normalize(text);

        // В комментариях допустимы абзацы. Номера из таблицы вставляют по одному в строке.
        boolean comment = "reason".equals(field) || "comment".equals(field)
            || "problem".equals(field) || "note".equals(field);
        boolean numbers = "inventoryNo".equals(field);
        for (int i = 0; i < text.length(); i++) {
            char c = text.charAt(i);
            if (c == '\n' && (comment || numbers)) continue;
            if (c == '\t' && comment) continue;
            if (Character.isISOControl(c) || (!comment && Character.getType(c) == Character.FORMAT)) {
                return context.reportInputMismatch(String.class, "Недопустимый символ");
            }
        }
        return text;
    }
}
