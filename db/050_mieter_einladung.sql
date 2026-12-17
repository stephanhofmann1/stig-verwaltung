-- Mieterbereich: persönliche Einladung, Sperre, Hausinfos
--
-- WARUM
--
-- Bisher kam in den Mieterbereich nur, wessen E-Mail-Adresse schon am
-- Kontakt stand. Bei 10 von 29 Mietern fehlt sie. Stephan am 17.12.2026:
-- "individualisierte Einladungslinks für einzelne Mieter ... mit egal
-- welcher E-Mail-Adresse identifizieren".
--
-- WIE
--
--   1. Die Verwaltung erzeugt zu EINEM Mietverhältnis einen Code. Er gilt
--      14 Tage und einmal. Gespeichert ist nur sein Hash.
--   2. Der Mieter öffnet den Link und trägt seine Adresse ein. Damit ist
--      noch nichts erreicht: Es geht eine Mail mit einem Bestätigungslink
--      an genau diese Adresse.
--   3. Erst die Bestätigung löst die Einladung ein, hinterlegt die Adresse
--      (mieter_login) und meldet an.
--
-- Den Code weiterzugeben heißt den Zugang weiterzugeben. Deshalb gibt es
-- die Sperre: Sie beendet auch laufende Sitzungen (mieter_sitzung_gilt).
--
-- mieter_login steht neben kontakt_email und ersetzt es nicht. Eine
-- Adresse kann am Kontakt stehen, ohne dass jemand damit hinein soll, und
-- zwei Personen einer Wohnung können sich mit eigener Adresse anmelden.

BEGIN;

-- ---------------------------------------------------------------------------
-- Tabellen
-- ---------------------------------------------------------------------------

CREATE TABLE mieter_einladung (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    mandant_id         uuid NOT NULL REFERENCES mandant(id) ON DELETE CASCADE
                            DEFAULT aktueller_mandant(),
    mietverhaeltnis_id uuid NOT NULL,
    -- Nur der Hash. Wer die Datenbank liest, kann niemanden einladen.
    code_hash          text NOT NULL UNIQUE,
    ablauf             timestamptz NOT NULL,
    eingeloest_am      timestamptz,
    angelegt_von       text,
    angelegt_am        timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT mieter_einladung_mv_fk
        FOREIGN KEY (mietverhaeltnis_id, mandant_id)
        REFERENCES mietverhaeltnis (id, mandant_id) ON DELETE CASCADE
);
CREATE INDEX mieter_einladung_mv_idx ON mieter_einladung (mietverhaeltnis_id, angelegt_am DESC);

CREATE TABLE mieter_login (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    mandant_id         uuid NOT NULL REFERENCES mandant(id) ON DELETE CASCADE
                            DEFAULT aktueller_mandant(),
    mietverhaeltnis_id uuid NOT NULL,
    email              text NOT NULL CHECK (email = lower(btrim(email)) AND email LIKE '%@%'),
    bestaetigt_am      timestamptz NOT NULL DEFAULT now(),
    -- Kam die Adresse erst durch die Einladung an den Kontakt? Nur dann
    -- nimmt das Entsperren sie dort wieder weg.
    am_kontakt_ergaenzt boolean NOT NULL DEFAULT false,
    CONSTRAINT mieter_login_mv_fk
        FOREIGN KEY (mietverhaeltnis_id, mandant_id)
        REFERENCES mietverhaeltnis (id, mandant_id) ON DELETE CASCADE,
    -- Eine Adresse führt zu genau einem Mietverhältnis. Sonst entschiede
    -- beim Anmelden das Datum, in wessen Wohnung jemand landet.
    CONSTRAINT mieter_login_email_key UNIQUE (mandant_id, email)
);
CREATE INDEX mieter_login_mv_idx ON mieter_login (mietverhaeltnis_id);

ALTER TABLE mieter_zugang
    ADD COLUMN einladung_id uuid REFERENCES mieter_einladung(id) ON DELETE CASCADE,
    ADD COLUMN email        text;

ALTER TABLE mietverhaeltnis
    ADD COLUMN mieter_gesperrt_am     timestamptz,
    ADD COLUMN mieter_entsperrt_am    timestamptz,
    ADD COLUMN mieter_sieht_zahlungen boolean NOT NULL DEFAULT true;
COMMENT ON COLUMN mietverhaeltnis.mieter_sieht_zahlungen IS
    'Zeigt der Mieterbereich den Zahlungsstand? Aus, solange Monate noch geklärt werden.';

-- Was im Haus zu wissen ist: WLAN, Türcodes, Müll, Notfall. Der Inhalt
-- liegt verschlüsselt (lib/fints/geheimnis.ts), weil Türcodes darunter sind.
CREATE TABLE hausinfo (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    mandant_id    uuid NOT NULL REFERENCES mandant(id) ON DELETE CASCADE
                       DEFAULT aktueller_mandant(),
    objekt_id     uuid NOT NULL,
    -- NULL: das ganze Haus. Sonst nur diese Einheiten.
    einheiten     uuid[] CHECK (einheiten IS NULL OR cardinality(einheiten) > 0),
    titel         text NOT NULL,
    titel_en      text,
    inhalt        bytea NOT NULL,
    sortierung    integer NOT NULL DEFAULT 0,
    geaendert_von text,
    geaendert_am  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT hausinfo_objekt_fk
        FOREIGN KEY (objekt_id, mandant_id)
        REFERENCES objekt (id, mandant_id) ON DELETE CASCADE
);
CREATE INDEX hausinfo_objekt_idx ON hausinfo (objekt_id, sortierung);

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['mieter_einladung','mieter_login','hausinfo'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE  ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY %I ON %I USING (mandant_id = aktueller_mandant())
                        WITH CHECK (mandant_id = aktueller_mandant())', t || '_mandant', t);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO stig_app', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- Wer darf gerade hinein?
-- ---------------------------------------------------------------------------

CREATE FUNCTION mieter_gesperrt(mv mietverhaeltnis) RETURNS boolean
LANGUAGE sql IMMUTABLE AS $$
    SELECT mv.mieter_gesperrt_am IS NOT NULL
       AND (mv.mieter_entsperrt_am IS NULL OR mv.mieter_entsperrt_am < mv.mieter_gesperrt_am);
$$;

-- Läuft das Mietverhältnis, und ist es nicht gesperrt?
CREATE FUNCTION mieter_mv_offen(p_mv uuid) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp STABLE AS $$
    SELECT EXISTS (
        SELECT 1 FROM mietverhaeltnis mv
         WHERE mv.id = p_mv
           AND mv.beginn <= current_date
           AND (mv.ende IS NULL OR mv.ende >= current_date)
           AND mv.status IN ('aktiv','gekuendigt')
           AND NOT mieter_gesperrt(mv));
$$;

-- Gilt eine Sitzung noch? Nach einer Sperre gelten auch nach dem Entsperren
-- nur Sitzungen, die danach entstanden sind.
CREATE FUNCTION mieter_sitzung_gilt(p_mv uuid, p_ausgestellt timestamptz) RETURNS boolean
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp STABLE AS $$
    SELECT mieter_mv_offen(p_mv)
       AND EXISTS (SELECT 1 FROM mietverhaeltnis mv
                    WHERE mv.id = p_mv
                      AND (mv.mieter_gesperrt_am IS NULL OR p_ausgestellt > mv.mieter_gesperrt_am));
$$;

-- ---------------------------------------------------------------------------
-- Die Einladung ansehen -- verbraucht nichts
--
-- Vorschauen in WhatsApp und Virenscanner rufen Links ab, bevor ein Mensch
-- es tut. Ansehen darf deshalb nichts verändern.
-- ---------------------------------------------------------------------------

CREATE FUNCTION mieter_einladung_ansehen(p_code_hash text)
RETURNS TABLE (mandant_id uuid, mietverhaeltnis_id uuid, anzeigename text,
               rufname text, einheit text, objekt text, beginn date, offen boolean)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp STABLE AS $$
    SELECT me.mandant_id, mv.id, k.anzeigename, k.rufname, e.bezeichnung, o.name,
           mv.beginn, mieter_mv_offen(mv.id)
      FROM mieter_einladung me
      JOIN mietverhaeltnis mv ON mv.id = me.mietverhaeltnis_id
      JOIN kontakt k ON k.id = mv.kontakt_id
      JOIN einheit e ON e.id = mv.einheit_id
      JOIN objekt  o ON o.id = e.objekt_id
     WHERE me.code_hash = p_code_hash
       AND me.eingeloest_am IS NULL
       AND me.ablauf > now()
       AND (mv.ende IS NULL OR mv.ende >= current_date)
       AND mv.status IN ('aktiv','gekuendigt','vertrag_versendet')
       AND NOT mieter_gesperrt(mv);
$$;

-- ---------------------------------------------------------------------------
-- Adresse eintragen: legt den Bestätigungslink an
-- ---------------------------------------------------------------------------

CREATE FUNCTION mieter_einladung_email(p_code_hash text, p_email text, p_token_hash text)
RETURNS TABLE (ergebnis text, mandant_id uuid, anzeigename text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    v_email text := lower(btrim(p_email));
    v_id uuid; v_mv uuid; v_mandant uuid; v_name text; v_offen boolean; v_zahl int;
BEGIN
    -- FOR UPDATE: Zwei gleichzeitige Anfragen zählen sonst beide bis vier.
    SELECT me.id INTO v_id FROM mieter_einladung me
     WHERE me.code_hash = p_code_hash AND me.eingeloest_am IS NULL AND me.ablauf > now()
       FOR UPDATE;
    SELECT a.mietverhaeltnis_id, a.mandant_id, a.anzeigename, a.offen
      INTO v_mv, v_mandant, v_name, v_offen
      FROM mieter_einladung_ansehen(p_code_hash) a;
    IF v_id IS NULL OR v_mv IS NULL OR NOT v_offen THEN
        RETURN QUERY SELECT 'ungueltig'::text, NULL::uuid, NULL::text; RETURN;
    END IF;

    SELECT count(*) INTO v_zahl FROM mieter_zugang mz
     WHERE mz.einladung_id = v_id AND mz.angelegt_am > now() - interval '1 hour';
    IF v_zahl >= 5 THEN
        RETURN QUERY SELECT 'zu_oft'::text, NULL::uuid, NULL::text; RETURN;
    END IF;

    -- Die Adresse gehört schon zu einem anderen laufenden Mietverhältnis.
    IF EXISTS (SELECT 1 FROM mieter_login ml
                WHERE ml.mandant_id = v_mandant AND ml.email = v_email
                  AND ml.mietverhaeltnis_id <> v_mv AND mieter_mv_offen(ml.mietverhaeltnis_id))
       OR EXISTS (SELECT 1 FROM kontakt_email ke
                    JOIN mietverhaeltnis m ON m.kontakt_id = ke.kontakt_id
                   WHERE ke.mandant_id = v_mandant AND lower(ke.email) = v_email
                     AND m.kontakt_id <> (SELECT x.kontakt_id FROM mietverhaeltnis x WHERE x.id = v_mv)
                     AND mieter_mv_offen(m.id))
    THEN
        RETURN QUERY SELECT 'vergeben'::text, NULL::uuid, NULL::text; RETURN;
    END IF;

    -- Wer sich vertippt hat, trägt noch einmal ein. Nur der letzte Link gilt.
    UPDATE mieter_zugang mz SET ablauf = now()
     WHERE mz.einladung_id = v_id AND mz.eingeloest_am IS NULL AND mz.ablauf > now();

    INSERT INTO mieter_zugang (mandant_id, mietverhaeltnis_id, token_hash, ablauf, einladung_id, email)
    VALUES (v_mandant, v_mv, p_token_hash, now() + interval '24 hours', v_id, v_email);

    RETURN QUERY SELECT 'ok'::text, v_mandant, v_name;
END;
$$;

-- ---------------------------------------------------------------------------
-- Link einlösen -- genau einmal, für Anmeldung und Bestätigung
-- ---------------------------------------------------------------------------

DROP FUNCTION mieter_zugang_einloesen(text);
CREATE FUNCTION mieter_zugang_einloesen(p_token_hash text)
RETURNS TABLE (mandant_id uuid, mietverhaeltnis_id uuid, anzeigename text,
               neue_email text, einheit text, objekt text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    z record; v_kontakt uuid; v_zahl int; v_neu int;
BEGIN
    UPDATE mieter_zugang mz SET eingeloest_am = now()
     WHERE mz.token_hash = p_token_hash AND mz.eingeloest_am IS NULL AND mz.ablauf > now()
       AND mieter_mv_offen(mz.mietverhaeltnis_id)
    RETURNING mz.mandant_id AS m, mz.mietverhaeltnis_id AS mv, mz.einladung_id AS e, mz.email AS mail
      INTO z;
    IF NOT FOUND THEN RETURN; END IF;

    IF z.e IS NOT NULL THEN
        UPDATE mieter_einladung me SET eingeloest_am = now()
         WHERE me.id = z.e AND me.eingeloest_am IS NULL;
        GET DIAGNOSTICS v_zahl = ROW_COUNT;
        IF v_zahl = 0 THEN RETURN; END IF;

        -- Dieselbe Person in einer neuen Wohnung: Die Adresse zieht mit um.
        -- Aus einem noch laufenden Mietverhältnis wird sie nie genommen.
        INSERT INTO mieter_login AS ml (mandant_id, mietverhaeltnis_id, email)
        VALUES (z.m, z.mv, z.mail)
        ON CONFLICT ON CONSTRAINT mieter_login_email_key DO UPDATE
           SET mietverhaeltnis_id = EXCLUDED.mietverhaeltnis_id, bestaetigt_am = now()
         WHERE ml.mietverhaeltnis_id = EXCLUDED.mietverhaeltnis_id
            OR NOT mieter_mv_offen(ml.mietverhaeltnis_id);
        GET DIAGNOSTICS v_zahl = ROW_COUNT;
        IF v_zahl = 0 THEN RAISE EXCEPTION 'Adresse inzwischen vergeben'; END IF;

        SELECT mv.kontakt_id INTO v_kontakt FROM mietverhaeltnis mv WHERE mv.id = z.mv;

        -- Viele Mieter haben vor dem Einzug als Interessent geschrieben. Dann
        -- hängt die Adresse an diesem alten Kontakt, und eine Meldung des
        -- Mieters landete dort statt bei seiner Wohnung.
        UPDATE kontakt_email ke SET kontakt_id = v_kontakt, ist_primaer = false
          FROM kontakt k
         WHERE ke.mandant_id = z.m AND lower(ke.email) = z.mail
           AND k.id = ke.kontakt_id AND k.id <> v_kontakt
           AND k.rolle = 'interessent'
           AND NOT EXISTS (SELECT 1 FROM mietverhaeltnis m WHERE m.kontakt_id = k.id);
        GET DIAGNOSTICS v_zahl = ROW_COUNT;

        INSERT INTO kontakt_email (mandant_id, kontakt_id, email)
        SELECT z.m, v_kontakt, z.mail
         WHERE NOT EXISTS (SELECT 1 FROM kontakt_email ke
                            WHERE ke.mandant_id = z.m AND lower(ke.email) = z.mail);
        GET DIAGNOSTICS v_neu = ROW_COUNT;
        IF v_zahl + v_neu > 0 THEN
            UPDATE mieter_login ml SET am_kontakt_ergaenzt = true
             WHERE ml.mandant_id = z.m AND ml.email = z.mail;
        END IF;

        UPDATE kontakt_email ke SET ist_primaer = true
         WHERE ke.mandant_id = z.m AND ke.kontakt_id = v_kontakt AND lower(ke.email) = z.mail
           AND NOT EXISTS (SELECT 1 FROM kontakt_email p
                            WHERE p.kontakt_id = v_kontakt AND p.ist_primaer);
    END IF;

    RETURN QUERY
    SELECT z.m, z.mv, k.anzeigename, CASE WHEN z.e IS NULL THEN NULL ELSE z.mail END,
           e.bezeichnung, o.name
      FROM mietverhaeltnis mv
      JOIN kontakt k ON k.id = mv.kontakt_id
      JOIN einheit e ON e.id = mv.einheit_id
      JOIN objekt  o ON o.id = e.objekt_id
     WHERE mv.id = z.mv;
END;
$$;

-- ---------------------------------------------------------------------------
-- Anmelden mit einer hinterlegten Adresse (ersetzt die Fassung aus 018)
--
-- Neu: Die selbst bestätigte Adresse (mieter_login) geht vor, und ein
-- gesperrter Zugang bekommt keinen Link.
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION mieter_zugang_anfordern(
    p_email text, p_token_hash text, p_minuten int DEFAULT 60)
RETURNS TABLE (mandant_id uuid, mietverhaeltnis_id uuid, anzeigename text)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
    treffer record; zuletzt int;
BEGIN
    SELECT t.mv_id, t.m_id, t.anzeigename INTO treffer
      FROM (
        SELECT mv.id AS mv_id, mv.mandant_id AS m_id, k.anzeigename, 1 AS rang, mv.beginn
          FROM mieter_login ml
          JOIN mietverhaeltnis mv ON mv.id = ml.mietverhaeltnis_id
          JOIN kontakt k ON k.id = mv.kontakt_id
         WHERE ml.email = lower(btrim(p_email))
        UNION ALL
        SELECT mv.id, mv.mandant_id, k.anzeigename, 2, mv.beginn
          FROM kontakt_email ke
          JOIN kontakt k ON k.id = ke.kontakt_id
          JOIN mietverhaeltnis mv ON mv.kontakt_id = k.id
         WHERE lower(ke.email) = lower(btrim(p_email))
      ) t
     WHERE mieter_mv_offen(t.mv_id)
     ORDER BY t.rang, t.beginn DESC
     LIMIT 1;
    IF NOT FOUND THEN RETURN; END IF;

    SELECT count(*) INTO zuletzt FROM mieter_zugang mz
     WHERE mz.mietverhaeltnis_id = treffer.mv_id
       AND mz.einladung_id IS NULL
       AND mz.angelegt_am > now() - interval '1 hour';
    IF zuletzt >= 5 THEN
        -- Nach außen ununterscheidbar von einer unbekannten Adresse.
        RAISE LOG 'Mieter-Anmeldelink begrenzt fuer Mietverhaeltnis %', treffer.mv_id;
        RETURN;
    END IF;

    UPDATE mieter_zugang mz SET ablauf = now()
     WHERE mz.mietverhaeltnis_id = treffer.mv_id
       AND mz.einladung_id IS NULL
       AND mz.eingeloest_am IS NULL AND mz.ablauf > now();

    INSERT INTO mieter_zugang (mandant_id, mietverhaeltnis_id, token_hash, ablauf)
    VALUES (treffer.m_id, treffer.mv_id, p_token_hash,
            now() + make_interval(mins => greatest(5, least(p_minuten, 1440))));
    RETURN QUERY SELECT treffer.m_id, treffer.mv_id, treffer.anzeigename;
END;
$$;

-- Absender einer Meldung. Ohne Adresse am Kontakt zählt die des Zugangs.
CREATE OR REPLACE FUNCTION mieter_email(p_mv uuid)
RETURNS TABLE (email text, anzeigename text)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp STABLE AS $$
    SELECT t.email, t.anzeigename FROM (
        SELECT ke.email, k.anzeigename, CASE WHEN ke.ist_primaer THEN 1 ELSE 2 END AS rang, ke.email AS s
          FROM mietverhaeltnis mv
          JOIN kontakt k ON k.id = mv.kontakt_id
          JOIN kontakt_email ke ON ke.kontakt_id = k.id
         WHERE mv.id = p_mv
        UNION ALL
        SELECT ml.email, k.anzeigename, 3, ml.email
          FROM mieter_login ml
          JOIN mietverhaeltnis mv ON mv.id = ml.mietverhaeltnis_id
          JOIN kontakt k ON k.id = mv.kontakt_id
         WHERE ml.mietverhaeltnis_id = p_mv
    ) t ORDER BY t.rang, t.s LIMIT 1;
$$;

CREATE FUNCTION mieter_hausinfos(p_mv uuid)
RETURNS TABLE (titel text, titel_en text, inhalt bytea)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp STABLE AS $$
    SELECT h.titel, h.titel_en, h.inhalt
      FROM mietverhaeltnis mv
      JOIN einheit e  ON e.id = mv.einheit_id
      JOIN hausinfo h ON h.objekt_id = e.objekt_id AND h.mandant_id = mv.mandant_id
     WHERE mv.id = p_mv
       AND mieter_mv_offen(mv.id)
       -- eltern_id: Ein Haken an der WG gilt für alle ihre Zimmer.
       AND (h.einheiten IS NULL OR e.id = ANY (h.einheiten) OR e.eltern_id = ANY (h.einheiten))
     ORDER BY h.sortierung, h.titel;
$$;

DO $$
DECLARE f text;
BEGIN
    FOREACH f IN ARRAY ARRAY[
        'mieter_mv_offen(uuid)', 'mieter_sitzung_gilt(uuid, timestamptz)',
        'mieter_einladung_ansehen(text)', 'mieter_einladung_email(text, text, text)',
        'mieter_zugang_einloesen(text)', 'mieter_zugang_anfordern(text, text, int)',
        'mieter_email(uuid)', 'mieter_hausinfos(uuid)'] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO stig_app', f);
    END LOOP;
END $$;

COMMIT;
