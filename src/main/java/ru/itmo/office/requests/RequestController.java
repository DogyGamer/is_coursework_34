package ru.itmo.office.requests;

import java.io.IOException;
import java.util.*;
import jakarta.validation.Valid;
import org.springframework.core.io.FileSystemResource;
import org.springframework.http.*;
import org.springframework.web.bind.annotation.*;
import org.springframework.web.multipart.MultipartFile;

@RestController
@RequestMapping("/api/requests")
public class RequestController {
    private final RequestService service;

    public RequestController(RequestService service) {
        this.service = service;
    }

    @GetMapping("/dashboard")
    public Map<String, Object> dashboard(@RequestParam(defaultValue = "30") int days) {
        return service.dashboard(days);
    }

    @GetMapping
    public Map<String, Object> page(@RequestParam(defaultValue = "mine") String scope,
                                   @RequestParam(defaultValue = "all") String filter,
                                   @RequestParam(defaultValue = "") String search,
                                   @RequestParam(defaultValue = "0") int page) {
        return service.page(scope, filter, search, page);
    }

    @GetMapping("/{id}")
    public Map<String, Object> card(@PathVariable int id) {
        return service.detail(id);
    }

    @GetMapping("/{id}/act")
    public ResponseEntity<FileSystemResource> act(@PathVariable int id) {
        var file = service.act(id);
        String name = file.getFilename();
        return ResponseEntity.ok().contentType(MediaType.APPLICATION_OCTET_STREAM)
                .header("Content-Disposition", "attachment; filename=act-" + id + name.substring(name.lastIndexOf('.')))
                .body(file);
    }

    @PostMapping
    public Map<String, Integer> submit(@Valid @RequestBody Forms.Request form) {
        return Map.of("id", service.submit(form));
    }

    @PostMapping("/{id}/edit")
    public void edit(@PathVariable int id, @RequestParam long version, @Valid @RequestBody Forms.Request form) {
        service.edit(id, version, form);
    }

    @PostMapping("/{id}/cancel")
    public void cancel(@PathVariable int id, @RequestParam long version) {
        service.cancel(id, version);
    }

    @PostMapping("/{id}/revise")
    public void revise(@PathVariable int id, @RequestParam long version,
                       @Valid @RequestBody Forms.Revision form) {
        service.revise(id, version, form);
    }

    @PostMapping("/{id}/correction")
    public void correct(@PathVariable int id, @RequestParam long version,
                        @Valid @RequestBody Forms.Correction form) {
        service.correct(id, version, form);
    }

    @PostMapping("/{id}/decision")
    public void decide(@PathVariable int id, @RequestParam long version, @Valid @RequestBody Forms.Decision form) {
        service.decide(id, version, form);
    }

    @PostMapping("/{id}/wait")
    public void waitForStock(@PathVariable int id, @RequestParam long version, @Valid @RequestBody Forms.Wait form) {
        service.waitForStock(id, version, form);
    }

    @PostMapping("/{id}/book")
    public void book(@PathVariable int id, @RequestParam long version, @Valid @RequestBody Forms.Booking form) {
        service.book(id, version, form);
    }

    @PostMapping("/{id}/give")
    public void give(@PathVariable int id, @RequestParam long version,
                     @RequestParam(required = false) List<Integer> assets,
                     @RequestParam(required = false) MultipartFile act) throws IOException {
        service.give(id, version, assets == null ? List.of() : assets, act);
    }

    @PostMapping("/{id}/confirm")
    public void confirm(@PathVariable int id, @RequestParam long version, @Valid @RequestBody Forms.Receipt form) {
        service.confirm(id, version, form);
    }

    @PostMapping("/{id}/return/{asset}")
    public void notifyReturn(@PathVariable int id, @RequestParam long version, @PathVariable int asset) {
        service.notifyReturn(id, version, asset);
    }

    @PostMapping("/{id}/accept/{asset}")
    public void accept(@PathVariable int id, @RequestParam long version, @PathVariable int asset,
                       @Valid @RequestBody Forms.Return form) {
        service.accept(id, version, asset, form);
    }
}
