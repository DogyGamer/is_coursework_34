package ru.itmo.office.auth;

import jakarta.servlet.DispatcherType;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.security.authentication.AuthenticationServiceException;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.security.config.annotation.web.builders.HttpSecurity;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.security.web.SecurityFilterChain;

@Configuration
public class SecurityConfig {
    private static final Logger log = LoggerFactory.getLogger(SecurityConfig.class);

    @Bean
    BCryptPasswordEncoder passwords() {
        return new BCryptPasswordEncoder();
    }

    @Bean
    SecurityFilterChain security(HttpSecurity http) throws Exception {
        return http
            .authorizeHttpRequests(auth -> auth
                .dispatcherTypeMatchers(DispatcherType.ERROR, DispatcherType.ASYNC).permitAll()
                .requestMatchers("/", "/index.html", "/assets/**", "/api/csrf").permitAll()
                .requestMatchers("/api/admin/**").hasRole("ADMIN")
                .anyRequest().authenticated())
            .requestCache(cache -> cache.disable())
            .exceptionHandling(errors -> errors.authenticationEntryPoint(
                (req, res, ex) -> res.setStatus(401)))
            .formLogin(form -> form.loginProcessingUrl("/api/login")
                .successHandler((req, res, user) -> res.setStatus(204))
                .failureHandler((req, res, ex) -> {
                    if (ex instanceof AuthenticationServiceException) {
                        log.error("Не удалось проверить учётную запись в БД", ex);
                        res.setStatus(503);
                    } else {
                        res.setStatus(401);
                    }
                }).permitAll())
            // Spring удаляет авторизацию и CSRF. Параллельные запросы ещё читают сам HttpSession.
            .logout(logout -> logout.logoutUrl("/api/logout").invalidateHttpSession(false)
                .logoutSuccessHandler((req, res, user) -> res.setStatus(204)))
            .build();
    }
}
