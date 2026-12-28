CREATE TABLE cp_office (
    id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    name text NOT NULL UNIQUE CHECK (btrim(name) <> '')
);
COMMENT ON TABLE cp_office IS 'Курсовая ИС. Выдача продукции и оборудования';

CREATE TABLE cp_employee (
    id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    login text NOT NULL UNIQUE CHECK (btrim(login) <> ''),
    full_name text NOT NULL CHECK (btrim(full_name) <> ''),
    office_id int NOT NULL REFERENCES cp_office,
    manager_id int REFERENCES cp_employee,
    is_keeper boolean NOT NULL DEFAULT false,
    CHECK (manager_id <> id)
);

CREATE TABLE cp_item (
    id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    model text NOT NULL CHECK (btrim(model) <> ''),
    kind text NOT NULL CHECK (kind IN ('device','equipment')),
    UNIQUE (model, kind)
);

CREATE TABLE cp_stock (
    office_id int REFERENCES cp_office,
    item_id int REFERENCES cp_item,
    quantity int NOT NULL CHECK (quantity >= 0),
    PRIMARY KEY (office_id, item_id)
);

CREATE TABLE cp_asset (
    id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    inventory_no text NOT NULL UNIQUE CHECK (btrim(inventory_no) <> ''),
    office_id int NOT NULL REFERENCES cp_office,
    item_id int NOT NULL REFERENCES cp_item,
    working boolean NOT NULL DEFAULT true,
    incomplete boolean NOT NULL DEFAULT false
);

CREATE TABLE cp_request (
    id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    employee_id int NOT NULL REFERENCES cp_employee,
    item_id int NOT NULL REFERENCES cp_item,
    quantity int NOT NULL CHECK (quantity > 0),
    reason text NOT NULL CHECK (btrim(reason) <> ''),
    period tstzrange,
    revision int NOT NULL DEFAULT 1 CHECK (revision > 0),
    created_at timestamptz NOT NULL DEFAULT now(),
    status text NOT NULL DEFAULT 'pending'
        CHECK (status IN ('pending','approved','waiting',
            'issued','rejected','cancelled')),
    wait_reason text CHECK (btrim(wait_reason) <> ''),
    CHECK ((status = 'waiting') = (wait_reason IS NOT NULL)),
    CHECK (period IS NULL OR (NOT isempty(period) AND lower_inc(period)
        AND NOT upper_inc(period) AND NOT upper_inf(period)
        AND isfinite(lower(period)) AND isfinite(upper(period))))
);

CREATE TABLE cp_decision (
    request_id int REFERENCES cp_request,
    revision int CHECK (revision > 0),
    manager_id int NOT NULL REFERENCES cp_employee,
    approved boolean NOT NULL,
    comment text,
    decided_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (request_id, revision),
    CHECK (approved OR coalesce(btrim(comment), '') <> '')
);

CREATE TABLE cp_booking (
    id int GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    request_id int NOT NULL REFERENCES cp_request,
    asset_id int NOT NULL REFERENCES cp_asset,
    keeper_id int NOT NULL REFERENCES cp_employee,
    period tstzrange NOT NULL,
    booked_at timestamptz NOT NULL DEFAULT now(),
    released_at timestamptz,
    CHECK (released_at >= booked_at),
    -- Диапазоны поддерживают GiST без расширения btree_gist.
    -- Два одноэлементных диапазона пересекаются только при совпадении номера.
    CONSTRAINT cp_no_overlap EXCLUDE USING gist
        (int4range(asset_id, asset_id, '[]') WITH &&, period WITH &&)
        WHERE (released_at IS NULL)
);

CREATE TABLE cp_issue (
    request_id int PRIMARY KEY REFERENCES cp_request,
    office_id int NOT NULL REFERENCES cp_office,
    keeper_id int NOT NULL REFERENCES cp_employee,
    issued_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    act_path text CHECK (btrim(act_path) <> '')
);

-- Один экземпляр из акта. Дата возврата своя для каждого номера.
CREATE TABLE cp_loan (
    request_id int REFERENCES cp_issue,
    asset_id int REFERENCES cp_asset,
    requested_at timestamptz,
    returned_at timestamptz,
    accepted_by int REFERENCES cp_employee,
    complete boolean,
    working boolean,
    note text,
    PRIMARY KEY (request_id, asset_id),
    CHECK (num_nonnulls(returned_at, accepted_by, complete, working) IN (0,4)),
    CHECK (returned_at >= requested_at),
    CHECK (returned_at IS NOT NULL OR note IS NULL)
);

CREATE TABLE cp_receipt (
    request_id int PRIMARY KEY REFERENCES cp_issue,
    received_at timestamptz NOT NULL DEFAULT now(),
    problem text CHECK (btrim(problem) <> ''),
    ticket text CHECK (btrim(ticket) <> ''),
    CHECK (ticket IS NULL OR problem IS NOT NULL)
);

CREATE TABLE cp_log (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    actor_id int NOT NULL REFERENCES cp_employee,
    happened_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    relation_name text NOT NULL,
    action text NOT NULL,
    before_row jsonb,
    after_row jsonb
);

CREATE INDEX cp_my_requests ON cp_request (employee_id, created_at DESC, id DESC);
CREATE INDEX cp_pending ON cp_request (employee_id, created_at)
WHERE status = 'pending';
CREATE INDEX cp_by_model ON cp_asset (item_id, office_id) WHERE working;
CREATE INDEX cp_by_asset ON cp_booking (asset_id, upper(period))
WHERE released_at IS NULL;
CREATE INDEX cp_by_request ON cp_booking (request_id) WHERE released_at IS NULL;
CREATE UNIQUE INDEX cp_open_loan ON cp_loan (asset_id) WHERE returned_at IS NULL;

-- Для неявки достаточно сравнить время с правой границей. Историю не удаляем.
CREATE VIEW cp_booking_state AS
SELECT b.*,
    CASE WHEN b.released_at IS NOT NULL THEN 'released'
         WHEN i.request_id IS NOT NULL THEN 'issued'
         WHEN upper(b.period) <= statement_timestamp() THEN 'expired'
         ELSE 'reserved' END AS state
FROM cp_booking b LEFT JOIN cp_issue i USING (request_id);

CREATE VIEW cp_catalog AS
SELECT s.office_id, s.item_id, s.quantity AS available
FROM cp_stock s
UNION ALL
SELECT a.office_id, a.item_id, count(*) FILTER (
    WHERE a.working AND l.asset_id IS NULL AND NOT EXISTS (
        SELECT 1 FROM cp_booking b WHERE b.asset_id = a.id
        AND b.released_at IS NULL AND b.period @> statement_timestamp()
    ))::int
FROM cp_asset a LEFT JOIN cp_loan l ON l.asset_id = a.id AND l.returned_at IS NULL
GROUP BY a.office_id, a.item_id;
