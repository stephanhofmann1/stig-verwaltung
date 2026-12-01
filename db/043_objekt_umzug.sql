-- Ein Haus mit allem, was dazugehört, in einen anderen Mandanten umziehen
--
-- ANLASS
--
-- Mannheim (Augartenstraße 91) gehört Stephan privat, steht aber bisher
-- im Mandanten der STIG eGbR -- Igor sieht dort Mieterin, Miete und
-- Schriftverkehr. Stephan am 02.12.2026: Ludwigshafen gehört zur STIG,
-- Mannheim ihm. Mannheim zieht deshalb in einen eigenen Mandanten.
--
-- WAS DIE FUNKTION TUT
--
-- objekt_umzug(objekt, ziel, ausfuehren) sammelt alles ein, was am Haus
-- hängt: von oben nach unten über jeden Fremdschlüssel der Datenbank --
-- Einheiten, Mietverhältnisse, Sollstellungen, Kündigungen, Dokumente,
-- Vorgänge, Nachrichten, Anhänge, Belege, Fristen, Konten mit Buchungen
-- und Zuordnungen. Die Liste der Tabellen steht nicht hier, sie kommt aus
-- pg_constraint: Eine Tabelle, die nächstes Jahr dazukommt, zieht mit, ohne
-- dass jemand an diese Datei denken muss.
--
-- Nach oben ist es heikler. Ein Mietverhältnis zeigt auf einen Kontakt;
-- zieht das Mietverhältnis um, muss der Kontakt mit -- aber nur, wenn ihn
-- sonst nichts im alten Mandanten braucht. Ein Handwerker, der in beiden
-- Häusern gearbeitet hat, kann nicht in zwei Mandanten zugleich stehen.
-- Solche Stellen sind KONFLIKTE: Sie werden gemeldet, und es wird nichts
-- umgezogen. Eine Ausnahme ist die Sammel-Einlieferung eines Belegs
-- (beleg.lieferung_id): Sie sagt nur, mit welchem Paket ein Beleg kam, und
-- wird beim Umzug gelöst statt zum Hindernis.
--
-- WIE ES GEPRÜFT WIRD
--
--   ausfuehren = false  Nur zählen und Konflikte melden. Ändert nichts.
--   ausfuehren = true   Umziehen, dann JEDEN Fremdschlüssel der Datenbank
--                       nachprüfen: kein Verweis ins Leere, kein Verweis
--                       über eine Mandantengrenze. Findet sich einer, bricht
--                       die Funktion ab, und die Transaktion geht zurück.
--
-- Während des Umzugs sind die Fremdschlüssel-Prüfungen aus
-- (session_replication_role = replica, nur für diese Transaktion). Anders
-- geht es nicht: Die zusammengesetzten Schlüssel (id, mandant_id) lassen
-- weder Eltern noch Kinder zuerst umziehen. Die Nachprüfung danach ersetzt
-- die ausgesetzte Prüfung vollständig. Darum darf das nur der Superuser,
-- nie die Anwendung, und nur über umzug.sh mit Sicherung davor.

BEGIN;

CREATE OR REPLACE FUNCTION umzug_verweise()
RETURNS TABLE (kind text, spalte text, eltern text, nullbar boolean)
LANGUAGE sql STABLE AS $$
    -- Je Fremdschlüssel zwischen Mandantentabellen die eine Spalte, die
    -- auf eltern.id zeigt. mandant_id in zusammengesetzten Schlüsseln und
    -- Nebenspalten wie einheit.objekt_id (in einheit -> einheit) fallen weg.
    SELECT ck.relname::text, ca.attname::text, pk.relname::text, NOT ca.attnotnull
      FROM pg_constraint co
      JOIN pg_class ck ON ck.oid = co.conrelid
      JOIN pg_class pk ON pk.oid = co.confrelid
      CROSS JOIN LATERAL generate_subscripts(co.conkey, 1) AS i
      JOIN pg_attribute ca ON ca.attrelid = co.conrelid  AND ca.attnum = co.conkey[i]
      JOIN pg_attribute pa ON pa.attrelid = co.confrelid AND pa.attnum = co.confkey[i]
     WHERE co.contype = 'f'
       AND pa.attname = 'id'
       AND ck.relnamespace = 'public'::regnamespace
       AND pk.relname <> 'mandant'
       AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = ck.oid AND x.attname = 'mandant_id' AND NOT x.attisdropped)
       AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = ck.oid AND x.attname = 'id' AND NOT x.attisdropped)
       AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = pk.oid AND x.attname = 'mandant_id' AND NOT x.attisdropped);
$$;

-- Verweise, die beim Umzug gelöst werden dürfen statt aufzuhalten.
CREATE OR REPLACE FUNCTION umzug_loesbar(p_kind text, p_spalte text) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
    SELECT (p_kind, p_spalte) IN (('beleg', 'lieferung_id'));
$$;

CREATE OR REPLACE FUNCTION objekt_umzug(p_objekt uuid, p_ziel uuid, p_ausfuehren boolean DEFAULT false)
RETURNS TABLE (tabelle text, anzahl bigint, hinweis text)
LANGUAGE plpgsql AS $$
DECLARE
    v_quelle uuid;
    v       record;
    k       record;
    n       bigint;
    neu     bigint;
    runde   integer := 0;
    fehler  bigint := 0;
BEGIN
    SELECT o.mandant_id INTO v_quelle FROM objekt o WHERE o.id = p_objekt;
    IF v_quelle IS NULL THEN RAISE EXCEPTION 'Objekt % nicht gefunden.', p_objekt; END IF;
    IF NOT EXISTS (SELECT 1 FROM mandant m WHERE m.id = p_ziel) THEN
        RAISE EXCEPTION 'Zielmandant % nicht gefunden.', p_ziel;
    END IF;
    IF v_quelle = p_ziel THEN RAISE EXCEPTION 'Das Objekt steht schon in diesem Mandanten.'; END IF;

    DROP TABLE IF EXISTS umzug_zeile, umzug_konflikt;
    CREATE TEMP TABLE umzug_zeile (tab text, id uuid, PRIMARY KEY (tab, id)) ON COMMIT DROP;
    CREATE TEMP TABLE umzug_konflikt (tab text, id uuid, verweis text, ziel_tab text, ziel_id uuid) ON COMMIT DROP;
    INSERT INTO umzug_zeile VALUES ('objekt', p_objekt);

    LOOP
        runde := runde + 1;
        neu := 0;

        -- Nach unten: alles, was auf eine umziehende Zeile zeigt.
        FOR v IN SELECT * FROM umzug_verweise() LOOP
            EXECUTE format(
                'INSERT INTO umzug_zeile
                 SELECT %L, c.id FROM %I c
                  WHERE c.mandant_id = $1
                    AND c.%I IN (SELECT z.id FROM umzug_zeile z WHERE z.tab = %L)
                 ON CONFLICT DO NOTHING',
                v.kind, v.kind, v.spalte, v.eltern) USING v_quelle;
            GET DIAGNOSTICS n = ROW_COUNT;
            neu := neu + n;
        END LOOP;

        -- Nach oben: Kontakte, die NUR noch von umziehenden Zeilen gebraucht werden.
        FOR v IN SELECT * FROM umzug_verweise() WHERE eltern = 'kontakt' LOOP
            EXECUTE format(
                'INSERT INTO umzug_zeile
                 SELECT DISTINCT ''kontakt'', c.%I FROM %I c
                  WHERE c.id IN (SELECT z.id FROM umzug_zeile z WHERE z.tab = %L)
                    AND c.%I IS NOT NULL
                 ON CONFLICT DO NOTHING',
                v.spalte, v.kind, v.kind, v.spalte);
        END LOOP;
        -- ... und wieder heraus, sobald ihn etwas braucht, das an einem
        -- BLEIBENDEN Haus hängt: ein Mietverhältnis dort, ein Vorgang oder
        -- ein Beleg mit Haus- oder Einheitsbezug dort. Was an gar keinem
        -- Haus hängt (Mailadressen, Weisungen, Vorgänge ohne Haus), folgt
        -- dem Kontakt -- es gehört zu ihm, nicht zu einem Haus.
        DELETE FROM umzug_zeile z
         WHERE z.tab = 'kontakt'
           AND (EXISTS (SELECT 1 FROM mietverhaeltnis m
                         WHERE m.kontakt_id = z.id
                           AND NOT EXISTS (SELECT 1 FROM umzug_zeile y WHERE y.tab = 'mietverhaeltnis' AND y.id = m.id))
             OR EXISTS (SELECT 1 FROM vorgang g
                         WHERE g.kontakt_id = z.id
                           AND (g.objekt_id IS NOT NULL OR g.einheit_id IS NOT NULL)
                           AND NOT EXISTS (SELECT 1 FROM umzug_zeile y WHERE y.tab = 'vorgang' AND y.id = g.id))
             OR EXISTS (SELECT 1 FROM beleg b
                         WHERE b.kontakt_id = z.id
                           AND b.objekt_id IS NOT NULL
                           AND NOT EXISTS (SELECT 1 FROM umzug_zeile y WHERE y.tab = 'beleg' AND y.id = b.id)));

        SELECT count(*) INTO n FROM umzug_zeile;
        EXIT WHEN neu = 0 OR runde > 50;
    END LOOP;

    -- Konflikte: eine umziehende Zeile zeigt auf etwas, das bleibt.
    FOR v IN SELECT * FROM umzug_verweise() LOOP
        CONTINUE WHEN umzug_loesbar(v.kind, v.spalte);
        EXECUTE format(
            'INSERT INTO umzug_konflikt
             SELECT %L, c.id, %L, %L, c.%I FROM %I c
              WHERE c.id IN (SELECT z.id FROM umzug_zeile z WHERE z.tab = %L)
                AND c.%I IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM umzug_zeile y WHERE y.tab = %L AND y.id = c.%I)',
            v.kind, v.spalte, v.eltern, v.spalte, v.kind, v.kind, v.spalte, v.eltern, v.spalte);
    END LOOP;

    -- Bericht: was zieht um.
    FOR k IN SELECT z.tab, count(*) AS c FROM umzug_zeile z GROUP BY z.tab ORDER BY z.tab LOOP
        tabelle := k.tab; anzahl := k.c; hinweis := 'zieht um';
        RETURN NEXT;
    END LOOP;
    FOR k IN SELECT count(DISTINCT f.ziel_id) AS c FROM umzug_konflikt f WHERE f.ziel_tab = 'kontakt' LOOP
        CONTINUE WHEN k.c = 0;
        tabelle := 'kontakt'; anzahl := k.c;
        hinweis := 'wird für den neuen Bereich KOPIERT (auch im alten gebraucht, z. B. ein Handwerker für beide Häuser)';
        RETURN NEXT;
    END LOOP;
    FOR k IN SELECT f.tab, f.verweis, f.ziel_tab, count(*) AS c
               FROM umzug_konflikt f WHERE f.ziel_tab <> 'kontakt' GROUP BY 1, 2, 3 ORDER BY 1, 2 LOOP
        tabelle := k.tab; anzahl := k.c;
        hinweis := format('KONFLIKT: %s zeigt auf %s, das im alten Mandanten bleibt', k.verweis, k.ziel_tab);
        RETURN NEXT;
    END LOOP;

    IF NOT p_ausfuehren THEN
        tabelle := '—'; anzahl := NULL; hinweis := 'Probelauf: nichts geändert.';
        RETURN NEXT;
        RETURN;
    END IF;

    IF EXISTS (SELECT 1 FROM umzug_konflikt WHERE ziel_tab <> 'kontakt') THEN
        RAISE EXCEPTION 'Es gibt Konflikte -- nichts umgezogen. Erst im Probelauf ansehen und klären.';
    END IF;

    -- Umziehen. Nur in dieser Transaktion ohne Fremdschlüssel-Prüfung.
    SET LOCAL session_replication_role = replica;
    FOR k IN SELECT DISTINCT z.tab FROM umzug_zeile z LOOP
        EXECUTE format(
            'UPDATE %I SET mandant_id = $1 WHERE id IN (SELECT z.id FROM umzug_zeile z WHERE z.tab = %L)',
            k.tab, k.tab) USING p_ziel;
    END LOOP;
    FOR v IN SELECT * FROM umzug_verweise() LOOP
        CONTINUE WHEN NOT umzug_loesbar(v.kind, v.spalte);
        EXECUTE format(
            'UPDATE %I c SET %I = NULL
              WHERE c.id IN (SELECT z.id FROM umzug_zeile z WHERE z.tab = %L)
                AND c.%I IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM umzug_zeile y WHERE y.tab = %L AND y.id = c.%I)',
            v.kind, v.spalte, v.kind, v.spalte, v.eltern, v.spalte);
    END LOOP;

    -- Kontakte, die beide Bereiche brauchen, gibt es danach zweimal: das
    -- Original bleibt, die Kopie (mit Mailadressen und Telefonnummern)
    -- gehört dem neuen Bereich, und die umgezogenen Zeilen zeigen auf sie.
    FOR k IN SELECT DISTINCT f.ziel_id AS alt FROM umzug_konflikt f WHERE f.ziel_tab = 'kontakt' LOOP
        DECLARE neu_id uuid := gen_random_uuid();
        BEGIN
            INSERT INTO kontakt
            SELECT (jsonb_populate_record(NULL::kontakt,
                     to_jsonb(o) || jsonb_build_object('id', neu_id, 'mandant_id', p_ziel))).*
              FROM kontakt o WHERE o.id = k.alt;
            INSERT INTO kontakt_email
            SELECT (jsonb_populate_record(NULL::kontakt_email,
                     to_jsonb(e) || jsonb_build_object('id', gen_random_uuid(), 'kontakt_id', neu_id, 'mandant_id', p_ziel))).*
              FROM kontakt_email e WHERE e.kontakt_id = k.alt;
            INSERT INTO kontakt_telefon
            SELECT (jsonb_populate_record(NULL::kontakt_telefon,
                     to_jsonb(t) || jsonb_build_object('id', gen_random_uuid(), 'kontakt_id', neu_id, 'mandant_id', p_ziel))).*
              FROM kontakt_telefon t WHERE t.kontakt_id = k.alt;
            FOR v IN SELECT DISTINCT f.tab, f.verweis FROM umzug_konflikt f
                      WHERE f.ziel_tab = 'kontakt' AND f.ziel_id = k.alt LOOP
                EXECUTE format(
                    'UPDATE %I SET %I = $1 WHERE %I = $2 AND id IN (SELECT z.id FROM umzug_zeile z WHERE z.tab = %L)',
                    v.tab, v.verweis, v.verweis, v.tab) USING neu_id, k.alt;
            END LOOP;
        END;
    END LOOP;
    SET LOCAL session_replication_role = origin;

    -- Nachprüfung: jeder Verweis zwischen Mandantentabellen trifft eine
    -- Zeile im SELBEN Mandanten.
    FOR v IN SELECT * FROM umzug_verweise() LOOP
        EXECUTE format(
            'SELECT count(*) FROM %I c
              WHERE c.%I IS NOT NULL
                AND NOT EXISTS (SELECT 1 FROM %I p WHERE p.id = c.%I AND p.mandant_id = c.mandant_id)',
            v.kind, v.spalte, v.eltern, v.spalte) INTO n;
        IF n > 0 THEN
            RAISE WARNING 'Nachprüfung: %.% -> % trifft % mal nichts im selben Mandanten', v.kind, v.spalte, v.eltern, n;
            fehler := fehler + n;
        END IF;
    END LOOP;
    IF fehler > 0 THEN
        RAISE EXCEPTION 'Nachprüfung fehlgeschlagen (% Verweise) -- alles zurückgenommen.', fehler;
    END IF;

    -- Der Nummernkreis des Ziels muss hinter den mitgebrachten Vorgängen weiterzählen.
    UPDATE mandant m
       SET vorgang_zaehler = greatest(m.vorgang_zaehler,
             coalesce((SELECT max(vg.mandant_nummer) FROM vorgang vg WHERE vg.mandant_id = p_ziel), 0))
     WHERE m.id = p_ziel;

    tabelle := '—'; anzahl := NULL; hinweis := 'Umgezogen und nachgeprüft.';
    RETURN NEXT;
END $$;

-- Nur der Superuser. Die Anwendung kann keinen Umzug auslösen.
REVOKE ALL ON FUNCTION objekt_umzug(uuid, uuid, boolean) FROM PUBLIC;
REVOKE ALL ON FUNCTION umzug_verweise() FROM PUBLIC;
REVOKE ALL ON FUNCTION umzug_loesbar(text, text) FROM PUBLIC;

COMMIT;
