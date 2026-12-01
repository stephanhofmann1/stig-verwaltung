-- Die Akten: eine Ablage für alles, was zur Hausverwaltung gehört
--
-- WARUM
--
-- Bis hierher kannte die Datenbank drei Orte für Dateien: anhang (an einer
-- Mail), beleg (eine Rechnung) und dokument (an Haus, Einheit oder
-- Mietverhältnis, db/029). Alles andere -- der Bescheid vom Finanzamt, der
-- Brief der Versicherung, der Darlehensvertrag, die Unterlagen zum
-- Rechtsstreit -- lag in iCloud, in einem Ordnerbaum auf einem privaten
-- Rechner, neben privaten Dingen.
--
-- Stephan am 01.12.2026: "Ich will das alles dort haben. Alles an einem
-- Platz. Das Thema Hausverwaltung komplett ausgegliedert von meinen
-- privaten Daten."
--
-- WAS SICH AN dokument ÄNDERT
--
--   ordner         Ein Pfad innerhalb des Hauses ("Behörden/Stadt Gießen")
--                  oder -- ohne Haus -- innerhalb der allgemeinen Akten.
--                  Kein eigener Ordner-Datensatz: Ein Ordner ist da, wenn
--                  ein Dokument darin liegt, plus die Grundordner, die die
--                  Anwendung immer zeigt (lib/akten.ts). So kann es keinen
--                  verwaisten Ordner geben und keinen Ordner, dessen Name
--                  in zwei Tabellen auseinanderläuft.
--
--   Der Bezug wird freiwillig. db/029 verlangte Haus, Einheit oder
--   Mietverhältnis -- das war für Grundrisse richtig, für den
--   Grundsteuerbescheid der eGbR oder einen Kontoauszug nicht. Ein
--   Dokument ohne Bezug liegt in den allgemeinen Akten; der Grund des
--   alten CHECK ("eine Datei, die niemand mehr findet") ist durch den
--   Ordner erledigt: Jedes Dokument steht jetzt in einem Ordnerbaum.
--
--   Für Mieter ändert sich nichts. darfSehen() in lib/dokumente.ts verlangt
--   weiter einen passenden Bezug -- ein Dokument ohne Bezug sieht kein
--   Mieter, auch mit gesetztem Haken.
--
--   dokumentdatum, absender, volltext  Was im Dokument steht. Der Volltext
--                  kommt aus der Textebene des PDFs oder aus der
--                  Auswertung durch die KI; er ist das, wonach gesucht wird.
--   quelle         upload, posteingang, import, mail
--   inhalt_hash    Ganzer SHA-256 des Inhalts. Daran erkennt der Import
--                  eine Datei, die schon da ist.
--   vorgang_id     Der Vorgang, zu dem das Dokument gehört (Posteingang).

BEGIN;

ALTER TABLE dokument DROP CONSTRAINT IF EXISTS dokument_braucht_bezug;

ALTER TABLE dokument DROP CONSTRAINT IF EXISTS dokument_art_check;
ALTER TABLE dokument ADD CONSTRAINT dokument_art_check
    CHECK (art IN ('grundriss','foto','mietvertrag','uebergabeprotokoll',
                   'energieausweis','brief','bescheid','rechnung','vertrag',
                   'versicherung','bank','protokoll','sonstige'));

ALTER TABLE dokument
    ADD COLUMN IF NOT EXISTS ordner        text NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS dokumentdatum date,
    ADD COLUMN IF NOT EXISTS absender      text,
    ADD COLUMN IF NOT EXISTS volltext      text,
    ADD COLUMN IF NOT EXISTS quelle        text NOT NULL DEFAULT 'upload',
    ADD COLUMN IF NOT EXISTS inhalt_hash   text,
    ADD COLUMN IF NOT EXISTS vorgang_id    uuid,
    ADD COLUMN IF NOT EXISTS geaendert_am  timestamptz NOT NULL DEFAULT now();

ALTER TABLE dokument DROP CONSTRAINT IF EXISTS dokument_quelle_check;
ALTER TABLE dokument ADD CONSTRAINT dokument_quelle_check
    CHECK (quelle IN ('upload','posteingang','import','mail'));

-- Ein Ordnerpfad ist Text, der angezeigt wird -- nie ein Pfad auf der
-- Platte (dort liegt die Datei unter ihrem Hash, siehe lib/dokumente.ts).
-- Trotzdem wird er eng gehalten: ohne führenden oder schließenden
-- Schrägstrich, ohne leere Stufe, ohne "..", höchstens 8 Stufen. Ein
-- Pfad, der so aussieht wie einer auf der Platte, soll gar nicht erst
-- entstehen.
ALTER TABLE dokument DROP CONSTRAINT IF EXISTS dokument_ordner_form;
ALTER TABLE dokument ADD CONSTRAINT dokument_ordner_form
    CHECK (length(ordner) <= 300
       AND ordner !~ '(^/|/$|//|(^|/)\.\.?(/|$))'
       AND ordner !~ '[[:cntrl:]\\]'
       AND (ordner = '' OR cardinality(string_to_array(ordner, '/')) <= 8));

-- Der Volltext und die übrigen Angaben in einem Suchindex. Deutsch, damit
-- "Bescheide" auch "Bescheid" findet.
ALTER TABLE dokument ADD COLUMN IF NOT EXISTS suchtext tsvector
    GENERATED ALWAYS AS (
        to_tsvector('german',
            coalesce(bezeichnung, '') || ' ' || coalesce(dateiname, '') || ' ' ||
            coalesce(absender, '') || ' ' || coalesce(ordner, '') || ' ' ||
            coalesce(left(volltext, 200000), ''))
    ) STORED;

CREATE INDEX IF NOT EXISTS dokument_suchtext_idx ON dokument USING gin (suchtext);
CREATE INDEX IF NOT EXISTS dokument_ordner_idx   ON dokument (mandant_id, objekt_id, ordner);
CREATE INDEX IF NOT EXISTS dokument_hash_idx     ON dokument (mandant_id, inhalt_hash);
CREATE INDEX IF NOT EXISTS dokument_vorgang_idx  ON dokument (vorgang_id);

-- Vorgang als Ziel eines Verweises mit Mandantengrenze (Muster db/029).
-- Und dokument selbst als Ziel: Der Posteingang (db/039) verweist darauf.
DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dokument_id_mandant_key') THEN
        ALTER TABLE dokument ADD CONSTRAINT dokument_id_mandant_key UNIQUE (id, mandant_id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'vorgang_id_mandant_key') THEN
        ALTER TABLE vorgang ADD CONSTRAINT vorgang_id_mandant_key UNIQUE (id, mandant_id);
    END IF;
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'dokument_vorgang_fk') THEN
        -- SET NULL nur auf vorgang_id: Ein gelöschter Vorgang nimmt dem
        -- Dokument die Zugehörigkeit, nicht den Mandanten.
        ALTER TABLE dokument ADD CONSTRAINT dokument_vorgang_fk
            FOREIGN KEY (vorgang_id, mandant_id)
            REFERENCES vorgang (id, mandant_id) ON DELETE SET NULL (vorgang_id);
    END IF;
END $$;

COMMENT ON COLUMN dokument.ordner IS
    'Ordnerpfad in den Akten, z. B. "Behörden/Stadt Gießen". Leer = oberste '
    'Ebene. Anzeige-Text, nie ein Pfad auf der Platte.';
COMMENT ON COLUMN dokument.inhalt_hash IS
    'SHA-256 des Inhalts (64 Hexzeichen). Erkennt Dubletten beim Import.';

COMMIT;
