package ru.itmo.office.requests;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.HexFormat;
import java.util.UUID;
import javax.imageio.ImageIO;
import javax.imageio.stream.MemoryCacheImageInputStream;
import org.apache.pdfbox.Loader;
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

    private String extension(byte[] bytes) {
        if (bytes.length < 20) throw Problem.invalid("act", "Файл акта повреждён");
        HexFormat hex = HexFormat.of();
        String header = hex.formatHex(bytes, 0, 8);
        String footer = hex.formatHex(bytes, bytes.length - 8, bytes.length);
        try {
            if (new String(bytes, 0, 5, StandardCharsets.US_ASCII).equals("%PDF-")) {
                checkPdf(bytes);
                return ".pdf";
            }
            if (header.startsWith("ffd8ff") && footer.endsWith("ffd9")) {
                checkImage(bytes);
                return ".jpg";
            }
            if (header.equals("89504e470d0a1a0a") && footer.equals("49454e44ae426082")) {
                checkImage(bytes);
                return ".png";
            }
        } catch (IOException | IllegalArgumentException | IllegalStateException e) {
            throw Problem.invalid("act", "Не удалось открыть акт. Проверьте файл и приложите его заново");
        }
        throw Problem.invalid("act", "Проверьте файл акта. Поддерживаются PDF, JPEG и PNG");
    }

    private void checkPdf(byte[] bytes) throws IOException {
        // PDFBox умеет восстанавливать усечённый PDF. К акту нужен целый файл.
        int length = Math.min(1024, bytes.length);
        String end = new String(bytes, bytes.length - length, length, StandardCharsets.US_ASCII);
        if (!end.contains("startxref") || !end.stripTrailing().endsWith("%%EOF")) {
            throw Problem.invalid("act", "Файл PDF повреждён");
        }
        try (var pdf = Loader.loadPDF(bytes)) {
            if (!pdf.getPages().iterator().hasNext()) {
                throw Problem.invalid("act", "В файле PDF нет страниц");
            }
        }
    }

    private void checkImage(byte[] bytes) throws IOException {
        try (var input = new MemoryCacheImageInputStream(new ByteArrayInputStream(bytes))) {
            var readers = ImageIO.getImageReaders(input);
            if (!readers.hasNext()) throw Problem.invalid("act", "Не удалось прочитать изображение");
            var reader = readers.next();
            try {
                reader.setInput(input, true, true);
                // Проверяем чтение в уменьшенном разрешении. Сохраняем исходные байты.
                int step = Math.max(1, Math.max(reader.getWidth(0), reader.getHeight(0)) / 1024);
                var params = reader.getDefaultReadParam();
                params.setSourceSubsampling(step, step, 0, 0);
                reader.read(0, params);
            } finally {
                reader.dispose();
            }
        }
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
