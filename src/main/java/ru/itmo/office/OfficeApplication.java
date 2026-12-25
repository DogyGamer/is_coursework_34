package ru.itmo.office;

import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.builder.SpringApplicationBuilder;

@SpringBootApplication
public class OfficeApplication {
    public static void main(String[] args) {
        // Локальные настройки читаются и при запуске JAR из корня проекта.
        new SpringApplicationBuilder(OfficeApplication.class)
                .properties("spring.config.additional-location=optional:file:./src/main/resources/")
                .run(args);
    }
}
