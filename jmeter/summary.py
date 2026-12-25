"""Проверка JTL в формате CSV. Время в миллисекундах, без установки библиотек."""
import argparse
import csv
import math
import statistics
from collections import Counter, defaultdict

parser = argparse.ArgumentParser()
parser.add_argument("jtl")
parser.add_argument("--users", type=int, default=20)
parser.add_argument("--loops", type=int, default=10)
args = parser.parse_args()
with open(args.jtl, encoding="utf-8-sig", newline="") as stream:
    samples = list(csv.DictReader(stream))

labels = ["catalog", "requests", "submit", "card", "cancel", "loans"]
setup = ["setup.csrf", "setup.login", "setup.session", "setup.user"]
by_user = defaultdict(list)
by_action = defaultdict(list)
errors = 0
for row in samples:
    by_user[row["threadName"]].append(row)
    by_action[row["label"]].append(int(row["elapsed"]))
    if row["success"].lower() != "true":
        errors += 1

if not samples or not by_action["catalog"]:
    raise SystemExit("Нет рабочих запросов. Проверьте логины и подключение.")

def metrics(name, values):
    ordered = sorted(values)
    if not values:
        return
    p95 = ordered[math.ceil(0.95 * len(values)) - 1]
    print(f"{name:15} {len(values):6d} {statistics.mean(values):9.2f} {p95:7} {ordered[-1]:7}")

print("Операция         Кол-во   Среднее     p95    Макс. (мс)")
for label in labels:
    metrics(label, by_action[label])
work = [row for row in samples if row["label"] in labels]
metrics("Рабочие", [int(row["elapsed"]) for row in work])
metrics("С авторизацией", [int(row["elapsed"]) for row in samples])

expected = Counter({k: args.loops for k in labels})
expected.update(setup)
complete = len(by_user) == args.users and all(
    Counter(row["label"] for row in rows) == expected for rows in by_user.values()
)
intervals = []
for rows in by_user.values():
    times = sorted(int(r["timeStamp"]) for r in rows if r["label"] in labels)
    if len(times) > 1:
        intervals.append((times[-1] - times[0]) / (len(times) - 1))
if not intervals:
    raise SystemExit("Недостаточно данных для оценки интенсивности.")
peak = max(int(row["grpThreads"]) for row in work)
good = sum(row["success"].lower() == "true" and int(row["elapsed"]) <= 5000 for row in work)
rate = 100 * good / len(work)
print(f"Пользователей {len(by_user)}, одновременно до {peak}, ошибок {errors}")
print(f"Средний интервал одного пользователя от {min(intervals):.2f} до {max(intervals):.2f} мс")
print(f"Успешных ответов за 5 с {good}/{len(work)} ({rate:.2f}%)")
# Допуск на планирование потоков в среднем за весь тест.
passed = (complete and args.users >= 20 and peak >= 20 and errors == 0
          and max(intervals) <= 5050 and rate >= 95)
print("Требования 60 и 61 выполнены" if passed else "Проверка не пройдена")
raise SystemExit(0 if passed else 1)
