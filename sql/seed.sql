\set ON_ERROR_STOP on
BEGIN;
\ir context.sql
-- Для пустых таблиц сразу после create.sql. Номера в примерах начинаются с 1.
INSERT INTO cp_office(name) VALUES ('Санкт-Петербург'), ('Москва');
INSERT INTO cp_employee(login, full_name, office_id, manager_id, is_keeper) VALUES
  ('director', 'Ирина Волкова',     1, NULL, false),
  ('lead',     'Олег Котов',        1, 1, false),
  ('anna',     'Анна Орлова',       1, 2, false),
  ('spb',      'Максим Смирнов',    1, 2, true),
  ('msk',      'Екатерина Белова',  2, 2, true),
  ('ivan',     'Иван Зайцев',       2, 2, false);

-- Ещё 94 сотрудника. Логины test1...test94 использует JMeter.
WITH names AS (
    SELECT n, (n-1) / 2 % 10 + 1 AS first_name, ((n-1) / 20 + (n-1) / 2) % 10 + 1 AS last_name
    FROM generate_series(1,94) n
)
INSERT INTO cp_employee(login, full_name, office_id, manager_id)
SELECT 'test'||n,
    CASE WHEN n % 2 = 1 THEN
        (ARRAY['Андрей','Никита','Артём','Михаил','Дмитрий',
               'Роман','Алексей','Денис','Виктор','Кирилл'])[first_name] || ' ' ||
        (ARRAY['Соколов','Фёдоров','Кузнецов','Морозов','Андреев',
               'Карпов','Мельников','Савельев','Васильев','Егоров'])[last_name]
    ELSE
        (ARRAY['Мария','Ирина','Вероника','Елена','Алиса',
               'Ольга','Валерия','Софья','Марина','Юлия'])[first_name] || ' ' ||
        (ARRAY['Громова','Павлова','Соловьёва','Николаева','Крылова',
               'Петрова','Макарова','Тихонова','Козлова','Миронова'])[last_name]
    END,
    CASE WHEN n % 7 < 4 THEN 1 ELSE 2 END,
    2
FROM names ORDER BY n;

INSERT INTO cp_employee(login, full_name, office_id, manager_id)
VALUES ('lead_msk', 'Дмитрий Соколов', 2, 1);
UPDATE cp_employee SET manager_id = (SELECT id FROM cp_employee WHERE login='lead_msk')
WHERE office_id=2 AND login<>'lead_msk';

-- Первоначальный приход предшествует выдачам в загружаемой истории.
ALTER TABLE cp_log ALTER COLUMN happened_at SET DEFAULT (now() - interval '16 months');
SET LOCAL cp.actor = '4';
INSERT INTO cp_item(model, kind) VALUES
  ('USB-тестер T1', 'device'), ('Dell P2422H', 'equipment'),
  ('ThinkPad T14', 'equipment'), ('STM32 Nucleo', 'equipment');

INSERT INTO cp_stock VALUES (1,1,0);
INSERT INTO cp_asset(inventory_no,office_id,item_id) VALUES
  ('MON-01',1,2), ('MON-02',1,2), ('MON-03',1,2), ('NB-01',1,3), ('DEV-01',1,4);
SET LOCAL cp.actor = '5';
INSERT INTO cp_stock VALUES (2,1,5);
INSERT INTO cp_asset(inventory_no,office_id,item_id)
    VALUES ('MON-04',2,2), ('NB-02',2,3);

ALTER TABLE cp_log ALTER COLUMN happened_at SET DEFAULT clock_timestamp();
SET LOCAL cp.actor = '3';
SELECT cp_submit(1,2,'Показать тестеры на встрече с партнёрами'); -- 1
SELECT cp_submit(2,2,'На стенд',
    tstzrange(now()-interval '1 hour',now()+interval '2 days')); -- 2
SELECT cp_submit(3,1,'Для работы из дома'); -- 3
SELECT cp_submit(4,2,'Для отладки двух ревизий платы'); -- 4
SET LOCAL cp.actor = '6';
SELECT cp_submit(2,1,'В командировку',
    tstzrange(now()+interval '2 days',now()+interval '4 days')); -- 5
SELECT cp_submit(3,2,'Для запуска автотестов'); -- 6
SET LOCAL cp.actor = '2';
SELECT cp_submit(1,1,'Для демонстрации новой прошивки'); -- 7, для директора
SET LOCAL cp.actor = '3';
SELECT cp_submit(2,1,'На выставку',
    tstzrange(now()+interval '1 day',now()+interval '2 days')); -- 8
SELECT cp_submit(1,1,'Для проверки партии'); -- 9
SELECT cp_submit(4,1,'Проверить прошивку на плате'); -- 10
SELECT cp_submit(1,1,'Показать заказчику'); -- 11
SET LOCAL cp.actor = '2';
CALL cp_decide(1,1,true);
CALL cp_decide(2,1,true);
CALL cp_decide(3,1,true);
CALL cp_decide(4,1,true);
SET LOCAL cp.actor = '101'; -- lead_msk
CALL cp_decide(5,1,true);
CALL cp_decide(6,1,false,'Для запуска уже выделили сервер');
SET LOCAL cp.actor = '2';
CALL cp_decide(8,1,true);
CALL cp_decide(9,1,true);
CALL cp_decide(10,1,true);
CALL cp_decide(11,1,true);

SET LOCAL cp.actor = '5';
CALL cp_give(1);
SET LOCAL cp.actor = '4';
CALL cp_book(2,1);
CALL cp_book(2,2);
CALL cp_give(2,'acts/2.jpg',ARRAY[1,2]);
CALL cp_give(3,'acts/3.pdf',ARRAY[4]);
CALL cp_wait(4,'Для проверки нужны две платы. Ждём поставку.');
CALL cp_book(5,2);
CALL cp_book(8,3);
CALL cp_give(10,'acts/10.jpg',ARRAY[5]);
-- now() совпадает с началом общей транзакции загрузки, до самой выдачи.
ALTER TABLE cp_receipt ALTER COLUMN received_at SET DEFAULT clock_timestamp();
SET LOCAL cp.actor = '3';
CALL cp_confirm(1);
CALL cp_confirm(2,'У второго монитора нет кабеля питания','HD-147');
CALL cp_confirm(10,'Плата не определяется по USB');
ALTER TABLE cp_receipt ALTER COLUMN received_at SET DEFAULT now();
CALL cp_notify_return(2,1);
CALL cp_notify_return(10,5);
CALL cp_cancel(8);
CALL cp_edit(9,1,1,2,'Для проверки партии');
SET LOCAL cp.actor = '4';
CALL cp_accept(2,'MON-01',true,true);
CALL cp_accept(10,'DEV-01',true,false,'Плата не определяется по USB');

SELECT setseed(0.42);
ALTER TABLE cp_log ALTER COLUMN happened_at SET DEFAULT (now() - interval '16 months');
SET LOCAL TIME ZONE 'Europe/Moscow';
SET LOCAL cp.actor = '4';
INSERT INTO cp_item(model, kind) VALUES
    ('USB-хаб H1', 'device'), ('Зарядный модуль P2', 'device'),
    ('Датчик температуры T3', 'device'), ('Адаптер USB-C A2', 'device'),
    ('Logitech C920', 'equipment'), ('Lenovo ThinkBook 14', 'equipment'),
    ('Dell U2723QE', 'equipment'), ('ESP32 DevKit', 'equipment'),
    ('Модуль LTE M4', 'device');

DO $$
DECLARE
    office int;
    models int[] := ARRAY[2,2,2,2,3,3,3,12,9,9,10,10,11,11,12];
BEGIN
    FOR office IN 1..2 LOOP
        PERFORM set_config('cp.actor', (office + 3)::text, true);
        INSERT INTO cp_asset(inventory_no,office_id,item_id)
        SELECT 'INV-'||n, office, models[1 + floor(random()*array_length(models,1))::int]
        FROM generate_series(1,993) n
        WHERE office = CASE WHEN n % 7 < 4 THEN 1 ELSE 2 END;
        INSERT INTO cp_stock(office_id,item_id,quantity)
        SELECT office, id, 40 + floor(random()*45)::int
        FROM cp_item WHERE kind='device' AND id BETWEEN 5 AND 8;
    END LOOP;
END $$;

-- Архив загружается одной транзакцией. В журнале сохраняем время каждого
-- действия, иначе у всей истории были бы даты запуска генератора.
ALTER TABLE cp_log ALTER COLUMN happened_at SET DEFAULT current_setting('cp.event_at')::timestamptz;
DO $$
DECLARE
    requests int := 5600 - (SELECT count(*) FROM cp_request);
    issues int := 5000 - (SELECT count(*) FROM cp_issue);
    person cp_employee;
    asset cp_asset;
    office int;
    keeper int;
    req int;
    item int;
    qty int;
    reason text;
    equipment boolean;
    asset_no int := 0;
    devices int[] := ARRAY[5,5,5,5,5,6,6,6,7,7,8,8,8,8];
    sample record;
    day date;
    submitted timestamptz;
    decided timestamptz;
    issued timestamptz;
    received timestamptz;
    requested timestamptz;
    returned timestamptz;
    term tstzrange;
    expiring int := 0;
BEGIN
    -- Сначала обрабатываем старые заявки. Открытые поступили за последние дни.
    FOR sample IN
        SELECT n, CASE WHEN n % 180=0 THEN 101
                       WHEN n % 90=0 THEN 2
                       WHEN n % 41=0 THEN 4 + (n % 2)
                       ELSE 7 + floor(random()*94)::int END AS person_id,
               CASE
                   WHEN n <= issues THEN 'issued'
                   WHEN n <= issues + 334 THEN 'rejected'
                   WHEN n <= requests - 32 THEN 'cancelled'
                   WHEN n <= requests - 20 THEN 'waiting'
                   WHEN n <= requests - 10 THEN 'approved'
                   ELSE 'pending' END AS state,
               floor(random() * CASE
                   WHEN n <= requests - 32 THEN 450
                   WHEN n <= requests - 20 THEN 12
                   ELSE 3 END)::int AS age
        FROM generate_series(1, requests) n
        ORDER BY age DESC, n
    LOOP
        day := current_date - sample.age;
        IF extract(isodow FROM day) > 5 AND random() < 0.85 THEN
            day := day - (extract(isodow FROM day)::int - 5);
        END IF;
        issued := day + time '11:00' + random() * interval '7 hours';
        IF issued >= now() THEN issued := now() - random() * interval '3 hours'; END IF;
        submitted := issued - interval '1 hour' - random() * interval '3 hours';
        IF random() < 0.55 THEN
            submitted := submitted - (1 + floor(random()*3)) * interval '1 day';
        END IF;
        decided := submitted + interval '5 min' + random()*interval '50 min';
        SELECT * INTO STRICT person FROM cp_employee WHERE id = sample.person_id;
        office := person.office_id;
        equipment := random() < 0.43;
        qty := 1;
        term := NULL;

        IF sample.state = 'waiting' THEN
            -- Плата сейчас в ремонте, модули ещё не поступили.
            item := CASE WHEN sample.n % 3 = 0 THEN 4 ELSE 13 END;
            reason := CASE WHEN item=4 THEN 'Проверка загрузчика на плате'
                           ELSE 'Испытания связи в полевых условиях' END;
        ELSIF equipment THEN
            asset_no := asset_no % 993 + 1;
            SELECT * INTO STRICT asset FROM cp_asset WHERE inventory_no='INV-'||asset_no;
            item := asset.item_id;
            office := asset.office_id;
            reason := CASE
                WHEN item IN (2,11) THEN 'Второй экран для работы с макетами'
                WHEN item = 12 THEN 'Проверка новой версии прошивки'
                WHEN item = 9 THEN 'Видеосвязь с инженерами другого офиса'
                ELSE 'Рабочее место на время выезда к заказчику' END;
            IF sample.state = 'issued' AND sample.age BETWEEN 2 AND 12 THEN
                IF expiring < 4 THEN
                    -- Четыре действующих срока закончатся в ближайшую минуту.
                    term := tstzrange(issued, date_trunc('minute', clock_timestamp()) + interval '1 min');
                    expiring := expiring + 1;
                ELSE
                    term := tstzrange(issued, current_date + (1 + sample.n % 9) + time '18:00');
                END IF;
            END IF;
        ELSE
            item := devices[1 + floor(random()*array_length(devices,1))::int];
            qty := CASE WHEN random() < 0.73 THEN 1 ELSE 2 + sample.n % 3 END;
            reason := (ARRAY['Демонстрация заказчику','Проверка совместимости с новой платой',
                             'Подготовка стенда к выставке','Испытания опытной партии',
                             'Оснащение рабочего места'])[1 + sample.n % 5];
        END IF;
        keeper := office + 3;
        PERFORM set_config('cp.actor', person.id::text, true);
        PERFORM set_config('cp.event_at', submitted::text, true);
        INSERT INTO cp_request(employee_id,item_id,quantity,reason,created_at,period)
        VALUES (person.id,item,qty,reason,submitted,term) RETURNING id INTO req;
        IF sample.state = 'pending' THEN CONTINUE; END IF;
        PERFORM set_config('cp.event_at', decided::text, true);
        IF sample.state = 'cancelled' THEN
            CALL cp_cancel(req);
            CONTINUE;
        END IF;

        PERFORM set_config('cp.actor', person.manager_id::text, true);
        INSERT INTO cp_decision(request_id,revision,manager_id,approved,comment,decided_at)
        VALUES (req,1,person.manager_id,sample.state <> 'rejected',
            CASE WHEN sample.state = 'rejected' THEN
                (ARRAY['Для стенда уже выделили комплект','Уточните количество и срок',
                       'Можно использовать оборудование отдела'])[1 + sample.n % 3]
            END, decided);
        IF sample.state IN ('approved','rejected') THEN CONTINUE; END IF;

        PERFORM set_config('cp.actor', keeper::text, true);
        IF sample.state = 'waiting' THEN
            CALL cp_wait(req, CASE WHEN item = 4 THEN 'Ждём плату из ремонта'
                                   ELSE 'Ожидаем поставку модулей' END);
            CONTINUE;
        END IF;
        IF term IS NOT NULL THEN
            INSERT INTO cp_booking(request_id,asset_id,booked_at)
            VALUES (req,asset.id,decided);
        ELSIF NOT equipment THEN
            UPDATE cp_stock SET quantity = quantity + 60
            WHERE office_id=office AND item_id=item AND quantity < qty;
        END IF;
        PERFORM set_config('cp.event_at', issued::text, true);
        INSERT INTO cp_issue(request_id,office_id,keeper_id,issued_at,act_path)
        VALUES (req,office,keeper,issued,CASE WHEN equipment THEN 'acts/'||req||'.pdf' END);
        IF equipment THEN INSERT INTO cp_loan(request_id,asset_id) VALUES (req,asset.id); END IF;

        received := issued + (1 + sample.n % 115) * interval '1 minute';
        IF received <= now() AND (sample.age > 3 OR random() < 0.7) THEN
            PERFORM set_config('cp.actor', person.id::text, true);
            PERFORM set_config('cp.event_at', received::text, true);
            INSERT INTO cp_receipt(request_id,received_at,problem)
            VALUES (req,received,CASE WHEN sample.n % 89 = 0 THEN 'В комплекте не хватает кабеля' END);
        END IF;
        IF equipment AND sample.age > 30 THEN
            returned := issued + (3 + sample.n % 25) * interval '1 day';
            requested := returned - (15 + sample.n % 90) * interval '1 minute';
            PERFORM set_config('cp.actor', person.id::text, true);
            PERFORM set_config('cp.event_at', requested::text, true);
            UPDATE cp_loan SET requested_at=requested WHERE request_id=req AND asset_id=asset.id;


            PERFORM set_config('cp.actor', keeper::text, true);
            PERFORM set_config('cp.event_at', returned::text, true);
            UPDATE cp_loan SET returned_at=returned, accepted_by=keeper, complete=true, working=true
            WHERE request_id=req;
        END IF;
    END LOOP;
END $$;
ALTER TABLE cp_log ALTER COLUMN happened_at SET DEFAULT clock_timestamp();

SET CONSTRAINTS ALL IMMEDIATE;
\ir counts.sql
COMMIT;
