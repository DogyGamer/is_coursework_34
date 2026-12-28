package ru.itmo.office.common;

import java.util.Map;
import org.postgresql.util.PSQLException;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.dao.DataAccessException;
import org.springframework.dao.DataAccessResourceFailureException;
import org.springframework.http.ResponseEntity;
import org.springframework.http.converter.HttpMessageNotReadableException;
import org.springframework.transaction.CannotCreateTransactionException;
import org.springframework.web.ErrorResponse;
import org.springframework.web.bind.MethodArgumentNotValidException;
import org.springframework.web.bind.MissingServletRequestParameterException;
import org.springframework.web.bind.annotation.ExceptionHandler;
import org.springframework.web.bind.annotation.RestControllerAdvice;
import org.springframework.web.method.annotation.MethodArgumentTypeMismatchException;
import org.springframework.web.multipart.MaxUploadSizeExceededException;
import org.springframework.web.util.DisconnectedClientHelper;
import tools.jackson.core.JacksonException;

@RestControllerAdvice
public class Errors {
    private static final Logger log = LoggerFactory.getLogger(Errors.class);

    @ExceptionHandler(Problem.class)
    ResponseEntity<?> problem(Problem p) {
        return ResponseEntity.status(p.status).body(Map.of("message", p.getMessage(), "field", p.field));
    }

    @ExceptionHandler(MethodArgumentNotValidException.class)
    ResponseEntity<?> invalid(MethodArgumentNotValidException e) {
        var error = e.getBindingResult().getFieldError();
        if (error == null) {
            return problem(new Problem(400, "Проверьте поля формы"));
        }
        String field = error.getField();
        return problem(Problem.invalid(field.substring(field.lastIndexOf('.') + 1), error.getDefaultMessage()));
    }

    @ExceptionHandler(MaxUploadSizeExceededException.class)
    ResponseEntity<?> tooLarge() {
        return problem(Problem.invalid("act", "Размер акта не должен превышать 10 МБ"));
    }

    @ExceptionHandler(MethodArgumentTypeMismatchException.class)
    ResponseEntity<?> invalidParameter(MethodArgumentTypeMismatchException e) {
        return badValue(e.getName());
    }

    @ExceptionHandler(MissingServletRequestParameterException.class)
    ResponseEntity<?> missingParameter(MissingServletRequestParameterException e) {
        return badValue(e.getParameterName());
    }

    @ExceptionHandler(HttpMessageNotReadableException.class)
    ResponseEntity<?> malformed(HttpMessageNotReadableException e) {
        if (e.getCause() instanceof JacksonException json && !json.getPath().isEmpty()) {
            String field = json.getPath().get(json.getPath().size() - 1).getPropertyName();
            if (field != null) {
                return badValue(field);
            }
        }
        return problem(new Problem(400, "Не удалось прочитать данные формы. Проверьте заполненные поля."));
    }

    private ResponseEntity<?> badValue(String field) {
        String message = switch (field) {
            case "starts", "ends" -> "Укажите дату и время";
            case "enabled" -> "Выберите состояние учётной записи";
            case "keeper" -> "Укажите данные ответственного";
            case "login" -> "Введите логин латинскими буквами без пробелов";
            case "password" -> "Проверьте пароль и введите его заново";
            case "reason" -> "Проверьте текст причины";
            case "comment", "note" -> "Проверьте текст комментария";
            case "problem" -> "Проверьте описание проблемы";
            case "ticket" -> "Проверьте номер обращения";
            case "numberChecked" -> "Подтвердите совпадение инвентарного номера";
            case "complete" -> "Укажите комплектность";
            case "working" -> "Укажите состояние оборудования";
            case "role" -> "Выберите роль сотрудника";
            case "inventoryNo" -> "Уберите невидимые символы. Каждый номер вводите с новой строки";
            case "name", "fullName", "model" -> "Уберите переносы строк и невидимые символы";
            case "officeId" -> "Выберите офис";
            case "deputyId" -> "Проверьте заместителя";
            case "keeperId" -> "Выберите ответственного";
            case "managerId" -> "Выберите руководителя";
            case "previous", "quantity" -> "Укажите целое число";
            case "version", "officeVersion" -> "Откройте карточку заново и повторите действие";
            case "id", "itemId", "asset", "assets", "replace" -> "Проверьте выбранную позицию";
            case "page" -> "Проверьте номер страницы";
            case "token" -> "Откройте форму заявки заново";
            default -> "Проверьте значение поля";
        };
        return problem(Problem.invalid(field, message));
    }

    @ExceptionHandler({CannotCreateTransactionException.class, DataAccessResourceFailureException.class})
    ResponseEntity<?> disconnected(Exception e) {
        log.error("Нет соединения с базой", e);
        return problem(new Problem(503, "Нет связи с базой данных. Повторите попытку позже."));
    }

    @ExceptionHandler(DataAccessException.class)
    ResponseEntity<?> postgres(DataAccessException e) {
        if (e.getMostSpecificCause() instanceof PSQLException pg && pg.getServerErrorMessage() != null) {
            var error = pg.getServerErrorMessage();
            switch (pg.getSQLState()) {
                case "P0001":
                    return problem(new Problem(409, error.getMessage()));
                case "23P01":
                    return problem(new Problem(409, "На этот период уже есть бронь"));
                case "23505":
                    return problem(duplicate(error.getConstraint()));
                case "23503", "P0002":
                    return problem(new Problem(404, "Запись не найдена"));
                case "23514", "22000", "22003", "22008", "22021":
                    return problem(new Problem(400, "Проверьте значения полей"));
                case "40P01", "40001":
                    return problem(Problem.changed());
            }
        }
        log.error("Ошибка работы с базой", e);
        return problem(new Problem(503, "Не удалось выполнить операцию в базе"));
    }

    private Problem duplicate(String constraint) {
        if ("cp_office_name".equals(constraint) || "cp_office_name_key".equals(constraint)) {
            return Problem.invalid("name", "Такой офис уже есть");
        }
        if ("cp_employee_login_key".equals(constraint)) {
            return Problem.invalid("login", "Этот логин уже занят");
        }
        if ("cp_asset_inventory_no_key".equals(constraint) || "cp_inventory_number".equals(constraint)) {
            return Problem.invalid("inventoryNo", "Такой номер уже существует");
        }
        if ("cp_item_model_kind_key".equals(constraint) || "cp_model_name".equals(constraint)) {
            return Problem.invalid("model", "Модель с таким названием уже есть");
        }
        if ("cp_open_loan".equals(constraint)) {
            return new Problem(409, "Экземпляр ещё не вернули");
        }
        return Problem.changed();
    }

    @ExceptionHandler(Exception.class)
    ResponseEntity<?> unexpected(Exception e) {
        // При закрытии вкладки браузер прерывает ожидающий запрос.
        if (DisconnectedClientHelper.isClientDisconnectedException(e)) {
            return null;
        }
        if (e instanceof ErrorResponse error) {
            return problem(new Problem(error.getStatusCode().value(), "Не удалось выполнить действие. Проверьте данные и повторите попытку."));
        }
        log.error("Ошибка обработки запроса", e);
        return problem(new Problem(500, "Ошибка сервера. Проверьте результат операции."));
    }
}
