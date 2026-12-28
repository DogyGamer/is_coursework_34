-- Общий журнал сохраняет время и автора исходного события. Строки в него не копируем.
CREATE INDEX IF NOT EXISTS cp_log_time ON cp_log(happened_at DESC, id DESC);
CREATE INDEX IF NOT EXISTS cp_account_time ON cp_account_log(happened_at DESC, id DESC);

CREATE OR REPLACE VIEW cp_events AS
WITH events AS (
    SELECT l.id, l.happened_at, l.relation_name, l.action, l.request_id, l.actor_id,
           NULL::int AS employee_id, l.before_row, l.after_row,
           CASE l.relation_name
               WHEN 'cp_correction' THEN 'correction'
               WHEN 'cp_request' THEN 'request'
               WHEN 'cp_decision' THEN 'decision'
               WHEN 'cp_booking' THEN 'booking'
               WHEN 'cp_issue' THEN 'issue'
               WHEN 'cp_receipt' THEN 'receipt'
               WHEN 'cp_loan' THEN CASE
                   WHEN l.action='INSERT' THEN 'assignment'
                   WHEN l.after_row->>'returned_at' IS NOT NULL THEN 'return'
                   ELSE 'notice' END
               ELSE 'stock'
           END AS category
    FROM cp_visible_activity l
    WHERE NOT (l.action='UPDATE' AND (
        (l.relation_name='cp_asset' AND l.before_row->>'inventory_no' IS DISTINCT FROM l.after_row->>'inventory_no')
        OR (l.relation_name='cp_item' AND l.before_row->>'model' IS DISTINCT FROM l.after_row->>'model')
    ))
    UNION ALL
    SELECT -l.id, l.happened_at, 'cp_account', l.action, NULL, a.id, l.employee_id,
           NULL, NULL, 'account'
    FROM cp_account_log l JOIN cp_employee a ON a.login=l.actor
)
SELECT h.id, h.happened_at, h.category, h.relation_name, h.action, h.request_id,
       actor.login AS actor, actor.full_name AS actor_name,
       employee.login, employee.full_name, m.model, a.inventory_no, o.name AS office,
       h.after_row->>'status' AS status, h.after_row->>'revision' AS revision,
       (h.after_row->>'approved')::boolean AS approved,
       (h.after_row->>'complete')::boolean AS complete,
       (h.after_row->>'working')::boolean AS working,
       h.after_row->>'returned_at' IS NOT NULL AS returned,
       h.after_row->>'archived_at' IS NOT NULL AS archived,
       h.before_row->>'archived_at' IS NOT NULL AS was_archived,
       h.before_row->>'working' IS DISTINCT FROM h.after_row->>'working' AS condition_changed,
       h.before_row->>'quantity' AS previous,
       coalesce((h.after_row->>'quantity')::int,r.quantity) AS quantity,
       coalesce(h.after_row->>'archive_reason', h.after_row->>'comment', h.after_row->>'problem',
                h.after_row->>'wait_reason', h.after_row->>'note', h.after_row->>'reason') AS note,
       (h.after_row->>'incomplete')::boolean AS incomplete,
       (h.before_row->>'incomplete')::boolean AS was_incomplete
FROM events h
JOIN cp_employee actor ON actor.id=h.actor_id
LEFT JOIN cp_request r ON r.id=h.request_id
LEFT JOIN cp_employee employee ON employee.id=coalesce(h.employee_id,r.employee_id)
LEFT JOIN cp_asset a ON a.id=CASE WHEN h.relation_name='cp_asset' THEN (h.after_row->>'id')::int
                                   ELSE (h.after_row->>'asset_id')::int END
LEFT JOIN cp_item m ON m.id=CASE WHEN h.relation_name='cp_item' THEN (h.after_row->>'id')::int
                         ELSE coalesce((h.after_row->>'item_id')::int,a.item_id,r.item_id) END
LEFT JOIN cp_issue i ON i.request_id=h.request_id
LEFT JOIN cp_office o ON o.id=coalesce((h.after_row->>'office_id')::int, a.office_id,
    CASE WHEN h.category IN ('issue','return','receipt','correction') THEN i.office_id END);
