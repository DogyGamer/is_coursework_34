#!/usr/bin/env bash
# Запуск из корня проекта после Maven package. Рабочий сервер и SSH-туннель не нужны.
set -euo pipefail
cd "$(dirname "$0")/.."
project="$PWD"
if [[ ! -f target/office.jar ]]; then
  echo 'В IntelliJ IDEA выполните Maven → Lifecycle → package.' >&2
  exit 1
fi
for tool in java jmeter python3 initdb pg_ctl psql; do
  command -v "$tool" >/dev/null || { echo "Не найдена команда $tool" >&2; exit 1; }
done

umask 077
mkdir -p target/jmeter
out=$(mktemp -d "$project/target/jmeter/$(date +%Y%m%d-%H%M%S)-XXXXXX")
echo "Результаты — $out"
tmp=$(mktemp -d /tmp/office-load.XXXXXXXX)
cleanup() {
  if [[ -n ${app:-} ]]; then
    kill "$app" 2>/dev/null || true
    wait "$app" 2>/dev/null || true
  fi
  if [[ -f "$tmp/db/postmaster.pid" ]]; then
    pg_ctl -D "$tmp/db" -m fast -w stop >/dev/null || return 1
  fi
  rm -rf -- "$tmp"
}
trap cleanup EXIT
trap 'exit 130' INT TERM

# У каждого прогона свой кластер PostgreSQL и одноразовый пароль.
cd "$tmp"
export PGHOST="$tmp" PGUSER=office_load PGDATABASE=postgres
PGPORT=$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1",0)); print(s.getsockname()[1])')
export PGPORT
python3 -c 'import secrets; print(secrets.token_hex(16))' > password
initdb -D db -U "$PGUSER" --auth-local=trust --auth-host=scram-sha-256 --pwfile=password \
  --encoding=UTF8 --locale=C > "$out/setup.log"
pg_ctl -D db -l "$out/postgres.log" -o "-h 127.0.0.1 -k $tmp -p $PGPORT" -w start
psql -X -v ON_ERROR_STOP=1 -c 'CREATE SCHEMA office_load' \
  -f "$project/sql/create.sql" -f "$project/sql/seed.sql" \
  -f "$project/sql/app.sql" -f "$project/sql/accounts.sql" >> "$out/setup.log" 2>&1
psql -X -v ON_ERROR_STOP=1 -f "$project/jmeter/volume.sql"

cp "$project/src/main/resources/application.properties.sample" application.properties
cat >> application.properties <<EOF

server.port=0
spring.datasource.url=jdbc:postgresql://127.0.0.1:$PGPORT/postgres
spring.datasource.username=$PGUSER
spring.datasource.password=$(cat password)
EOF
java -jar "$project/target/office.jar" --spring.config.location=file:./application.properties \
  > "$out/server.log" 2>&1 &
app=$!
for i in {1..120}; do
  port=$(sed -n 's/.*Tomcat started on port \([0-9]*\).*/\1/p' "$out/server.log")
  if [[ -n "$port" ]] && kill -0 "$app" 2>/dev/null; then break; fi
  sleep 0.25
done
if [[ -z "$port" ]] || ! kill -0 "$app" 2>/dev/null; then
  echo "Ошибка запуска. Проверьте $out/server.log" >&2
  exit 1
fi

jmeter -n -t "$project/jmeter/office.jmx" -Jhost=127.0.0.1 -Jport="$port" \
  -Jusers=20 -Jloops=10 -Jinterval=5000 -j "$out/jmeter.log" -l "$out/result.jtl" -e -o "$out/html"
python3 "$project/jmeter/summary.py" "$out/result.jtl" --users 20 --loops 10 | tee "$out/summary.txt"
echo "Отчёт — $out/html/index.html"
