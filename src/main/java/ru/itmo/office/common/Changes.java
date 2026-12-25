package ru.itmo.office.common;

import java.util.*;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.context.request.async.DeferredResult;
import ru.itmo.office.requests.RequestRepository;

@RestController
public class Changes {
    public record Saved() {}
    private final RequestRepository requests;
    private String version = UUID.randomUUID().toString();
    private final Set<DeferredResult<Map<String, String>>> waiting = new HashSet<>();

    public Changes(RequestRepository requests) {
        this.requests = requests;
    }

    // Общий сигнал не содержит идентификаторов и данных пользователей.
    @GetMapping("/api/changes")
    public DeferredResult<Map<String, String>> watch(@RequestParam(defaultValue = "") String since) {
        Long next = requests.millisUntilNextChange();
        return subscribe(since, next == null ? 20_000L : Math.min(next, 20_000L));
    }

    private synchronized DeferredResult<Map<String, String>> subscribe(String since, long timeout) {
        var result = new DeferredResult<Map<String, String>>(timeout, Map.of("version", version));
        if (since.equals(version)) {
            waiting.add(result);
            result.onCompletion(() -> remove(result));
        } else {
            result.setResult(Map.of("version", version));
        }
        return result;
    }

    private synchronized void remove(DeferredResult<Map<String, String>> result) {
        waiting.remove(result);
    }

    @TransactionalEventListener
    public synchronized void committed(Saved event) {
        version = UUID.randomUUID().toString();
        for (var result : List.copyOf(waiting)) result.setResult(Map.of("version", version));
        waiting.clear();
    }
}
