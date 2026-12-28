-- Исправляем только подпись. Связи заявок и актов остаются по прежним id.
CREATE OR REPLACE PROCEDURE cp_fix_label(p_item int, p_asset int, p_original text,
                                       p_label text, p_reason text)
LANGUAGE plpgsql AS $$
DECLARE
    office int;
    old_label text;
    title text;
    target jsonb;
BEGIN
    IF NOT cp_is_admin(cp_actor()) THEN
        RAISE EXCEPTION 'Исправлять названия и номера может только администратор';
    END IF;
    IF coalesce(btrim(p_reason),'')='' OR length(p_reason)>500 THEN
        RAISE EXCEPTION 'Укажите причину исправления до 500 символов';
    END IF;
    IF coalesce(btrim(p_label),'')='' OR p_label ~ '[[:cntrl:]]' OR length(p_label)>120
       OR (p_asset IS NOT NULL AND length(p_label)>80) THEN
        RAISE EXCEPTION 'Проверьте новое значение';
    END IF;

    IF p_asset IS NULL THEN
        SELECT model INTO STRICT old_label FROM cp_item WHERE id=p_item FOR UPDATE;
        title := 'Модель';
    ELSE
        SELECT inventory_no, office_id INTO STRICT old_label, office
        FROM cp_asset WHERE id=p_asset AND item_id=p_item FOR UPDATE;
        IF EXISTS (SELECT FROM cp_loan WHERE asset_id=p_asset AND returned_at IS NULL)
           OR cp_reservations(p_asset)<>'' THEN
            RAISE EXCEPTION 'Номер нельзя изменить, пока действует выдача или бронь';
        END IF;
        title := 'Инвентарный номер';
    END IF;
    IF old_label IS DISTINCT FROM p_original THEN
        RAISE EXCEPTION 'Значение уже изменилось. Откройте форму заново';
    END IF;
    IF old_label=p_label THEN RAISE EXCEPTION 'Укажите новое значение'; END IF;

    IF p_asset IS NULL THEN
        UPDATE cp_item SET model=p_label WHERE id=p_item;
    ELSE
        PERFORM set_config('cp.correction','renumber',true);
        UPDATE cp_asset SET inventory_no=p_label WHERE id=p_asset;
        PERFORM set_config('cp.correction','',true);
    END IF;
    target := jsonb_build_object('item_id',p_item,'asset_id',p_asset,'office_id',office);
    INSERT INTO cp_log(actor_id,relation_name,action,before_row,after_row)
    VALUES (cp_actor(),'cp_label','UPDATE', target || jsonb_build_object('label',old_label),
            target || jsonb_build_object('label',p_label,'reason',p_reason,
                'note',title || ' ' || old_label || ' → ' || p_label || ' · ' || p_reason));
END $$;
