package ru.itmo.office.common;

import java.util.*;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.context.request.async.DeferredResult;

@RestController
public class Changes {
    public record Saved() {}
    private String version = UUID.randomUUID().toString();
    private final Set<DeferredResult<Map<String, String>>> waiting = new HashSet<>();

    // Общий сигнал не содержит идентификаторов и данных пользователей.
    @GetMapping("/api/changes")
    public synchronized DeferredResult<Map<String, String>> watch(@RequestParam(defaultValue = "") String since) {
        var result = new DeferredResult<Map<String, String>>(20_000L, Map.of("version", version));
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
