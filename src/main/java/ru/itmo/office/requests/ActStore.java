package ru.itmo.office.requests;

import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.HexFormat;
import java.util.UUID;
import org.slf4j.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.io.FileSystemResource;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.*;
import org.springframework.web.multipart.MultipartFile;
import ru.itmo.office.common.Problem;

@Component
public class ActStore {
    private static final Logger log = LoggerFactory.getLogger(ActStore.class);
    private final Path directory;

    public ActStore(@Value("${office.acts}") String directory) throws IOException {
        this.directory = Files.createDirectories(Path.of(directory).toAbsolutePath().normalize());
    }

    public String save(MultipartFile act) throws IOException {
        if (act == null || act.isEmpty()) {
            throw Problem.invalid("act", "Приложите непустой акт");
        }
        byte[] bytes = act.getBytes();
        String name = UUID.randomUUID() + extension(bytes);
        Path file = directory.resolve(name);
        Files.createFile(file);
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override
            public void afterCompletion(int status) {
                if (status == STATUS_ROLLED_BACK) {
                    try {
                        Files.deleteIfExists(file);
                    } catch (IOException e) {
                        log.error("Не удалось удалить неиспользованный акт {}", name, e);
                    }
                }
            }
        });
        Files.write(file, bytes, StandardOpenOption.WRITE, StandardOpenOption.SYNC);
        return "acts/" + name;
    }

    // Смотрим на содержимое файла, включая признак конца документа.
    private String extension(byte[] bytes) {
        if (bytes.length < 20) {
            throw Problem.invalid("act", "Файл акта повреждён");
        }
        if (new String(bytes, 0, 5, StandardCharsets.US_ASCII).equals("%PDF-")) {
            int length = Math.min(1024, bytes.length);
            String end = new String(bytes, bytes.length - length, length, StandardCharsets.US_ASCII);
            if (end.contains("startxref") && end.contains("%%EOF")) {
                return ".pdf";
            }
        }
        HexFormat hex = HexFormat.of();
        String header = hex.formatHex(bytes, 0, 8);
        String footer = hex.formatHex(bytes, bytes.length - 8, bytes.length);
        if (header.startsWith("ffd8ff") && footer.endsWith("ffd9")) {
            return ".jpg";
        }
        if (header.equals("89504e470d0a1a0a") && footer.equals("49454e44ae426082")) {
            return ".png";
        }
        throw Problem.invalid("act", "Проверьте файл акта. Поддерживаются PDF, JPEG и PNG");
    }

    public boolean exists(String path) {
        return path != null && path.matches("acts/[a-zA-Z0-9-]+[.](pdf|jpg|png)")
                && Files.isRegularFile(directory.resolve(path.substring(5)), LinkOption.NOFOLLOW_LINKS);
    }

    public FileSystemResource open(String path) {
        if (!exists(path)) {
            throw new Problem(404, "Копия акта не найдена");
        }
        return new FileSystemResource(directory.resolve(path.substring(5)));
    }
}
