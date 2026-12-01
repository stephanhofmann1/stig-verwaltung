-- Der Posteingang: Briefe hochladen, auswerten lassen, entscheiden
--
-- WARUM
--
-- Bis hierher lief die Papierpost so: Brief scannen, in iCloud in den
-- Ordner "0 Posteingang" legen, und ein Claude-Lauf auf dem Mac las ihn,
-- benannte ihn um, legte ihn ab und schrieb ins Posteingang-Log. Das hing
-- an einem Rechner, der wach sein musste, und an einem Ordner neben
-- privaten Dateien.
--
-- Jetzt kommt der Brief in die Verwaltung: hochladen, fotografieren oder
-- an post@ weiterleiten. Die KI liest ihn, ordnet ihn zu und schlägt vor,
-- was zu tun ist. Stephan entscheidet je Vorschlag mit Ja oder Nein; das
-- Portal führt aus.
--
-- DREI TABELLEN
--
--   posteingang  Ein eingegangenes Schriftstück und was die KI darin
--                gelesen hat (auswertung). Die Datei selbst ist ein
--                dokument (db/038) -- der Brief liegt damit sofort in den
--                Akten und ist durchsuchbar, auch bevor jemand entscheidet.
--
--   handlung     Ein Vorschlag ("Frist 15.12. eintragen") und was daraus
--                wurde. Die Entscheidung und ob Stephan ihn vorher
--                geändert hat, stehen dabei: Daran misst sich, ob eine
--                Art von Vorschlag künftig ohne Rückfrage laufen darf.
--
--   autonomie    Je Art: fragen (Vorgabe) oder selbst. "selbst" setzt nur
--                ein Mensch, nie die Anwendung -- die Anwendung schlägt es
--                höchstens vor, wenn die Zahlen dafür sprechen.
--
-- Der Notaus steht am Mandanten (automatik_aus): ein Schalter, der jede
-- selbsttätige Ausführung sofort anhält, ohne Einspielen.

BEGIN;

-- Ein Vorgang kann jetzt auch aus einem Brief entstehen.
ALTER TABLE vorgang DROP CONSTRAINT IF EXISTS vorgang_herkunft_check;
ALTER TABLE vorgang ADD CONSTRAINT vorgang_herkunft_check
    CHECK (herkunft IN ('email','kleinanzeigen','wg_gesucht','whatsapp',
                        'telefon','post','sonstige'));

ALTER TABLE mandant ADD COLUMN IF NOT EXISTS automatik_aus boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN mandant.automatik_aus IS
    'Notaus: true haelt jede selbsttaetige Ausfuehrung im Posteingang an. '
    'Vorschlaege entstehen weiter, ausgefuehrt wird nur nach Klick.';

-- ---------------------------------------------------------------------------
-- posteingang
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS posteingang (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    mandant_id      uuid NOT NULL REFERENCES mandant(id) ON DELETE CASCADE
                         DEFAULT aktueller_mandant(),
    dokument_id     uuid NOT NULL,
    kanal           text NOT NULL DEFAULT 'upload'
                    CHECK (kanal IN ('upload','kamera','mail','import')),
    status          text NOT NULL DEFAULT 'neu'
                    CHECK (status IN ('neu','ausgewertet','erledigt',
                                      'fehler','verworfen')),
    -- Was die KI gelesen hat, nach Prüfung durch lib/posteingang.ts.
    auswertung      jsonb,
    modell          text,
    fehler          text,
    vorgang_id      uuid,
    -- Wer hochgeladen hat bzw. von welcher Adresse weitergeleitet wurde.
    eingeliefert_von text,
    eingegangen_am  timestamptz NOT NULL DEFAULT now(),
    ausgewertet_am  timestamptz,
    erledigt_am     timestamptz,
    UNIQUE (id, mandant_id),
    FOREIGN KEY (dokument_id, mandant_id)
        REFERENCES dokument (id, mandant_id) ON DELETE CASCADE,
    FOREIGN KEY (vorgang_id, mandant_id)
        REFERENCES vorgang (id, mandant_id) ON DELETE SET NULL (vorgang_id)
);

CREATE INDEX IF NOT EXISTS posteingang_status_idx
    ON posteingang (mandant_id, status, eingegangen_am DESC);

-- ---------------------------------------------------------------------------
-- handlung
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS handlung (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    mandant_id      uuid NOT NULL REFERENCES mandant(id) ON DELETE CASCADE
                         DEFAULT aktueller_mandant(),
    posteingang_id  uuid NOT NULL,
    art             text NOT NULL
                    CHECK (art IN ('ablegen','frist','antwort','beleg',
                                   'weiterleiten','erledigen')),
    titel           text NOT NULL,
    begruendung     text,
    -- Was ausgeführt wird. Ändert Stephan etwas, steht das Geänderte hier
    -- und der ursprüngliche Vorschlag in vorschlag.
    parameter       jsonb NOT NULL DEFAULT '{}'::jsonb,
    vorschlag       jsonb NOT NULL DEFAULT '{}'::jsonb,
    status          text NOT NULL DEFAULT 'vorgeschlagen'
                    CHECK (status IN ('vorgeschlagen','abgelehnt',
                                      'ausgefuehrt','fehler')),
    geaendert       boolean NOT NULL DEFAULT false,
    -- true: ohne Rückfrage ausgeführt, weil die Art auf "selbst" stand.
    automatisch     boolean NOT NULL DEFAULT false,
    entschieden_von text,
    entschieden_am  timestamptz,
    ausgefuehrt_am  timestamptz,
    ergebnis        text,
    reihenfolge     integer NOT NULL DEFAULT 0,
    angelegt_am     timestamptz NOT NULL DEFAULT now(),
    FOREIGN KEY (posteingang_id, mandant_id)
        REFERENCES posteingang (id, mandant_id) ON DELETE CASCADE,
    -- Eine ausgeführte oder abgelehnte Handlung hat jemanden, der
    -- entschieden hat -- oder sie lief selbsttätig.
    CONSTRAINT handlung_entschieden
        CHECK (status = 'vorgeschlagen' OR automatisch
               OR entschieden_von IS NOT NULL)
);

CREATE INDEX IF NOT EXISTS handlung_post_idx ON handlung (posteingang_id, reihenfolge);
CREATE INDEX IF NOT EXISTS handlung_art_idx  ON handlung (mandant_id, art, entschieden_am DESC);

-- ---------------------------------------------------------------------------
-- autonomie
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS autonomie (
    mandant_id   uuid NOT NULL REFERENCES mandant(id) ON DELETE CASCADE
                      DEFAULT aktueller_mandant(),
    art          text NOT NULL
                 CHECK (art IN ('ablegen','frist','antwort','beleg',
                                'weiterleiten','erledigen')),
    stufe        text NOT NULL DEFAULT 'fragen' CHECK (stufe IN ('fragen','selbst')),
    geaendert_von text NOT NULL,
    geaendert_am timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (mandant_id, art)
);

-- ---------------------------------------------------------------------------
-- Mandantentrennung (Muster db/029)
-- ---------------------------------------------------------------------------

DO $$
DECLARE t text;
BEGIN
    FOREACH t IN ARRAY ARRAY['posteingang','handlung','autonomie'] LOOP
        EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
        EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I', t || '_mandant', t);
        EXECUTE format(
            'CREATE POLICY %I ON %I USING (mandant_id = aktueller_mandant()) '
            'WITH CHECK (mandant_id = aktueller_mandant())', t || '_mandant', t);
        EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO stig_app', t);
    END LOOP;
END $$;

-- ---------------------------------------------------------------------------
-- post@ als Eingangsadresse
-- ---------------------------------------------------------------------------
--
-- Wer einen Brief per Mail weiterleitet, schickt ihn an post@ der Domain,
-- unter der der Mandant seine Verwaltungsadresse hat. Eingetragen wird die
-- Adresse für jeden Mandanten, der eine Eingangsadresse verwaltung@... hat
-- -- ohne die fände die Mail ihren Mandanten nicht (db/012).
INSERT INTO mandant_adresse (adresse, mandant_id, art)
SELECT 'post@' || split_part(adresse, '@', 2), mandant_id, 'eingang'
  FROM mandant_adresse
 WHERE adresse LIKE 'verwaltung@%'
ON CONFLICT (adresse) DO NOTHING;

COMMIT;
