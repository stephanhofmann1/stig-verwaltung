-- Warteliste und Online-Buchung für Zimmer
--
-- WARUM
--
-- Stephan am 17.12.2026: Warteliste für ein Zimmer, wenige Angaben, der
-- Vertrag entsteht von selbst, ein Link zum Unterschreiben, der Geldeingang
-- wird automatisch geprüft, und am Einzugstag öffnet der Mieterbereich.
--
-- WIE
--
--   1. Wer interessiert ist, trägt sich auf der Website ein (warteliste).
--   2. Die Verwaltung bietet EINER Person EIN Zimmer an (zimmerbuchung,
--      Status 'angeboten'). Bis zur Frist ist das Zimmer reserviert.
--   3. Die Person ergänzt ihre Daten und unterschreibt. Erst jetzt entsteht
--      ein Mietverhältnis, und zwar als 'vertrag_versendet'. Das sperrt das
--      Zimmer, stellt aber keine Miete und öffnet keinen Zugang.
--   4. Sind erste Miete und erste Kautionsrate da, wird es 'aktiv'. Den Rest
--      regelt mieter_mv_offen (db/050): Der Mieterbereich öffnet am Tag des
--      Mietbeginns, keinen Tag früher. Ohne Zahlung bleibt er zu.
--
-- Es gibt absichtlich kein Feld für eine Ausweiskopie. Kopien sind nach der
-- Orientierungshilfe der Datenschutzkonferenz unzulässig; vermerkt wird nur,
-- dass der Ausweis vorgezeigt wurde.

BEGIN;

CREATE TABLE warteliste (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    mandant_id   uuid NOT NULL REFERENCES mandant(id) ON DELETE CASCADE
                      DEFAULT aktueller_mandant(),
    objekt_id    uuid NOT NULL,
    name         text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 120),
    email        text NOT NULL CHECK (email = lower(btrim(email)) AND email LIKE '%@%'),
    telefon      text,
    wunsch_ab    date,
    max_miete    integer CHECK (max_miete IS NULL OR max_miete BETWEEN 100 AND 10000),
    nachricht    text CHECK (length(nachricht) <= 1000),
    sprache      text NOT NULL DEFAULT 'de' CHECK (sprache IN ('de','en')),
    -- Persönlicher Link zum Ansehen und Löschen, gefunden über den Hash.
    code_hash    text NOT NULL UNIQUE,
    -- Der Code selbst, verschlüsselt (lib/fints/geheimnis.ts): spätere Mails
    -- brauchen den Link noch einmal.
    code         bytea NOT NULL,
    -- Wann zuletzt eine Mail an diese Adresse ging. Bremst wiederholtes
    -- Eintragen fremder Adressen.
    mail_am      timestamptz,
    gemeldet_am  timestamptz,
    angelegt_am  timestamptz NOT NULL DEFAULT now(),
    -- Sechs Monate nach dem letzten Eintragen wird gelöscht.
    loeschen_am  date NOT NULL DEFAULT current_date + 183,
    CONSTRAINT warteliste_objekt_fk
        FOREIGN KEY (objekt_id, mandant_id)
        REFERENCES objekt (id, mandant_id) ON DELETE CASCADE,
    CONSTRAINT warteliste_email_key UNIQUE (mandant_id, objekt_id, email)
);
CREATE INDEX warteliste_objekt_idx ON warteliste (objekt_id, angelegt_am);

CREATE TABLE zimmerbuchung (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    mandant_id       uuid NOT NULL REFERENCES mandant(id) ON DELETE CASCADE
                          DEFAULT aktueller_mandant(),
    einheit_id       uuid NOT NULL,
    status           text NOT NULL DEFAULT 'angeboten'
                     CHECK (status IN ('angeboten','unterschrieben','bezahlt','eingezogen',
                                       'abgelaufen','storniert','widerrufen')),
    code_hash        text NOT NULL UNIQUE,
    code             bytea NOT NULL,
    -- Steht im Verwendungszweck. Daran erkennt der Kontoabgleich die Zahlung.
    referenz         text NOT NULL,

    -- Angebot
    name             text NOT NULL,
    email            text NOT NULL CHECK (email = lower(btrim(email)) AND email LIKE '%@%'),
    telefon          text,
    sprache          text NOT NULL DEFAULT 'de' CHECK (sprache IN ('de','en')),
    beginn           date NOT NULL,
    kaltmiete        numeric(10,2) NOT NULL CHECK (kaltmiete > 0),
    nebenkosten      numeric(10,2) NOT NULL CHECK (nebenkosten >= 0),
    -- § 551 BGB: höchstens drei Nettokaltmieten, drei Raten.
    kaution          numeric(10,2) NOT NULL CHECK (kaution >= 0 AND kaution <= 3 * kaltmiete),
    -- Mehr als zwölf Monate bräuchten die Schriftform (§ 550 BGB).
    verzicht_monate  smallint NOT NULL DEFAULT 12 CHECK (verzicht_monate BETWEEN 0 AND 12),
    -- Vor Ort besichtigt? Davon hängt das gesetzliche Widerrufsrecht ab.
    besichtigt       boolean NOT NULL,
    ausweis_gesehen  date,
    frist            timestamptz NOT NULL,
    angeboten_von    text,
    angelegt_am      timestamptz NOT NULL DEFAULT now(),

    -- Angaben für den Vertrag
    voller_name      text,
    geburtsdatum     date,
    geburtsort       text,
    anschrift        text,
    daten_am         timestamptz,

    -- Unterschrift
    unterschrieben_am timestamptz,
    unterschrift     bytea,
    vertrag_hash     text,
    frueher_beginn   boolean NOT NULL DEFAULT false,
    zahlbar_bis      date,
    mietverhaeltnis_id uuid,

    -- Danach
    bezahlt_am       timestamptz,
    bezahlt_wie      text,
    erinnert_am      timestamptz,
    gemahnt_am       timestamptz,
    begruesst_am     timestamptz,
    beendet_am       timestamptz,
    beendet_wie      text,

    CONSTRAINT zimmerbuchung_einheit_fk
        FOREIGN KEY (einheit_id, mandant_id)
        REFERENCES einheit (id, mandant_id) ON DELETE CASCADE,
    CONSTRAINT zimmerbuchung_mv_fk
        FOREIGN KEY (mietverhaeltnis_id, mandant_id)
        REFERENCES mietverhaeltnis (id, mandant_id) ON DELETE SET NULL (mietverhaeltnis_id),
    CONSTRAINT zimmerbuchung_referenz_key UNIQUE (mandant_id, referenz),
    CONSTRAINT zimmerbuchung_unterschrift_voll CHECK (
        unterschrieben_am IS NULL OR
        (voller_name IS NOT NULL AND geburtsdatum IS NOT NULL AND anschrift IS NOT NULL
         AND zahlbar_bis IS NOT NULL))
);
-- Ein Zimmer, eine laufende Buchung. Das verhindert die Doppelvergabe in der
-- Datenbank, nicht erst in der Oberfläche.
CREATE UNIQUE INDEX zimmerbuchung_einmal_idx ON zimmerbuchung (einheit_id)
    WHERE status IN ('angeboten','unterschrieben','bezahlt');
CREATE INDEX zimmerbuchung_status_idx ON zimmerbuchung (status, beginn);

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['warteliste','zimmerbuchung'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE  ROW LEVEL SECURITY', t);
        EXECUTE format('CREATE POLICY %I ON %I USING (mandant_id = aktueller_mandant())
                        WITH CHECK (mandant_id = aktueller_mandant())', t || '_mandant', t);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO stig_app', t);
    END LOOP;
END $$;

-- Persönliche Links kommen ohne Anmeldung an. Diese beiden Funktionen sagen
-- nur, zu welchem Mandanten ein Link gehört; alles Weitere läuft danach unter
-- diesem Mandanten mit der gewohnten Trennung.
CREATE FUNCTION zimmerbuchung_finden(p_code_hash text)
RETURNS TABLE (mandant_id uuid, id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp STABLE AS $$
    SELECT b.mandant_id, b.id FROM zimmerbuchung b WHERE b.code_hash = p_code_hash;
$$;
CREATE FUNCTION warteliste_finden(p_code_hash text)
RETURNS TABLE (mandant_id uuid, id uuid)
LANGUAGE sql SECURITY DEFINER SET search_path = public, pg_temp STABLE AS $$
    SELECT w.mandant_id, w.id FROM warteliste w WHERE w.code_hash = p_code_hash;
$$;
REVOKE ALL ON FUNCTION zimmerbuchung_finden(text), warteliste_finden(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION zimmerbuchung_finden(text), warteliste_finden(text) TO stig_app;

COMMIT;
