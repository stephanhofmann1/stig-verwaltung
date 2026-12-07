BEGIN;

-- Briefversand über LetterXpress
--
-- WOFÜR
--
-- Nebenkostenabrechnungen, Zahlungserinnerungen und Mahnungen müssen dem
-- Mieter nachweisbar ZUGEHEN. Für die Abrechnung hängt daran die Frist
-- aus § 556 Abs. 3 BGB, für die Mahnung der Verzug. Eine Mail beweist das
-- nicht, und rund ein Dutzend Altmieter hat gar keine Adresse. Bisher hieß
-- das: PDF erzeugen, ausdrucken, zur Post, Einlieferungsbeleg aufheben.
--
-- LetterXpress druckt, kuvertiert und übergibt an die Deutsche Post,
-- auf Wunsch als Einwurf-Einschreiben, und liefert die Sendungsnummer
-- zurück. Diese Tabelle hält fest, was wann mit welchem Nachweis
-- hinausging.
--
-- WAS HIER BEWUSST NICHT AUTOMATISCH GESCHIEHT
--
-- Dieselbe Regel wie beim Mailversand (lib/versand.ts) und im Mahnwesen
-- (db/024): Nichts verlässt das Haus ohne einen Menschen, der es
-- freigibt. Ein Brief kostet Geld und lässt sich nicht zurückholen.
-- Zusätzlich verlangt der verbindliche Versand einen vorherigen
-- Probelauf (lib/briefe.ts, darfVersenden): Nur der Probelauf zeigt, ob
-- LetterXpress die Anschrift im Fenster findet.

-- ---------------------------------------------------------------------------
-- Zugang je Mandant
-- ---------------------------------------------------------------------------
--
-- Am Mandanten und nicht in der Umgebung, aus demselben Grund wie die
-- stille Kopie (db/037): Ein Schlüssel in der .env gilt für die ganze
-- Installation, und dann verschickte der zweite Kunde seine Briefe auf
-- Rechnung des ersten.
--
-- Der Schlüssel liegt verschlüsselt wie die FinTS-PIN (db/027,
-- lib/fints/geheimnis.ts, AES-256-GCM mit FINTS_SCHLUESSEL). Was das
-- schützt und was nicht, steht dort.

CREATE TABLE IF NOT EXISTS briefzugang (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    mandant_id   uuid NOT NULL REFERENCES mandant(id) ON DELETE CASCADE
                      DEFAULT aktueller_mandant(),
    anbieter     text NOT NULL DEFAULT 'letterxpress'
                      CHECK (anbieter IN ('letterxpress')),
    benutzer     text NOT NULL CHECK (benutzer <> ''),
    schluessel_verschluesselt bytea NOT NULL,
    -- 'test': Auch "Versenden" übermittelt nur in den Postkorb von
    -- LetterXpress, nichts wird gedruckt. 'live': Briefe gehen wirklich
    -- hinaus. Der Vorgabewert ist test -- wer einen Zugang einträgt,
    -- soll ihn erst ausprobieren können, ohne dass dabei Geld fließt.
    modus        text NOT NULL DEFAULT 'test' CHECK (modus IN ('test','live')),
    geaendert_am timestamptz NOT NULL DEFAULT now(),
    geaendert_von text,
    -- Ein Zugang je Mandant. Ziel des ON CONFLICT in lib/briefe.ts.
    UNIQUE (mandant_id)
);

ALTER TABLE briefzugang ENABLE ROW LEVEL SECURITY;
ALTER TABLE briefzugang FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS briefzugang_mandant ON briefzugang;
CREATE POLICY briefzugang_mandant ON briefzugang
    USING (mandant_id = aktueller_mandant())
    WITH CHECK (mandant_id = aktueller_mandant());
GRANT SELECT, INSERT, UPDATE, DELETE ON briefzugang TO stig_app;

-- Die Absenderanschrift, wie sie über dem Fenster und in der Fußzeile
-- eines Briefs steht. Mehrzeilig: Name, Straße, PLZ Ort.
--
-- Am Mandanten, weil sie dem Vermieter gehört und nicht dem Brief. NULL
-- heißt: nicht gepflegt -- dann erzeugt die Anwendung keinen Brief
-- (lib/briefe.ts). Ein Brief ohne Absender kommt als unzustellbar nicht
-- zurück, sondern nirgendwohin.
ALTER TABLE mandant ADD COLUMN IF NOT EXISTS postanschrift text;

-- ---------------------------------------------------------------------------
-- Der Brief
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS brief (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    mandant_id      uuid NOT NULL REFERENCES mandant(id) ON DELETE CASCADE
                         DEFAULT aktueller_mandant(),

    -- Bezüge, alle optional. Ein Brief aus dem Mahnwesen hängt an Vorgang
    -- und Mietverhältnis; eine hochgeladene Abrechnung nur am
    -- Mietverhältnis, wenn es ausgewählt wurde. Zusammengesetzte
    -- Fremdschlüssel wie in db/029: RLS prüft das Verweisziel nicht.
    vorgang_id         uuid,
    mietverhaeltnis_id uuid,
    -- Die Mail-Fassung, aus der dieser Brief entstand. Wird beim Anlegen
    -- verworfen, damit derselbe Text nicht zweimal hinausgeht.
    nachricht_id       uuid,

    art             text NOT NULL DEFAULT 'sonstiges'
                    CHECK (art IN ('nebenkostenabrechnung','zahlungserinnerung',
                                   'mahnung','sonstiges')),
    betreff         text NOT NULL,

    -- Die Anschrift, so wie sie im Fenster steht. Bei einer hochgeladenen
    -- Datei aus dem PDF gelesen (lib/briefe.ts, anschriftAusPdf), nicht
    -- eingetippt: Maßgeblich ist, was gedruckt wird.
    empfaenger      text NOT NULL CHECK (empfaenger <> ''),

    dateiname       text NOT NULL,
    ablage_pfad     text NOT NULL,
    groesse_bytes   bigint NOT NULL,
    seiten          integer NOT NULL CHECK (seiten > 0),
    -- sha256 des Inhalts, gekürzt wie in lib/dokumente.ts. Dient der
    -- Sperre gegen Doppelversand weiter unten.
    inhalt_hash     text NOT NULL,

    einschreiben    text NOT NULL DEFAULT 'einwurf'
                    CHECK (einschreiben IN ('einwurf','uebergabe','kein')),
    farbe           boolean NOT NULL DEFAULT true,
    duplex          boolean NOT NULL DEFAULT true,

    -- entwurf           angelegt, noch nicht übermittelt (Probelauf möglich)
    -- wird_uebermittelt Sperre während der Übermittlung -- verhindert,
    --                   dass ein Doppelklick zwei Briefe bezahlt
    -- uebermittelt      LetterXpress hat den Auftrag angenommen
    -- versendet         gedruckt und an die Post übergeben
    -- zugestellt        laut Sendungsverfolgung zugestellt
    -- fehler            abgelehnt, storniert oder Ausgang unklar
    -- verworfen         nicht versenden
    status          text NOT NULL DEFAULT 'entwurf'
                    CHECK (status IN ('entwurf','wird_uebermittelt','uebermittelt',
                                      'versendet','zugestellt','fehler','verworfen')),

    -- Der Probelauf. Eigene Spalten, weil er den Status nicht ändert: Ein
    -- geprobter Brief ist weiter ein Entwurf.
    probe_job_id    bigint,
    probe_am        timestamptz,
    probe_kosten    numeric(10,2),
    probe_anschrift text,

    -- Der echte Auftrag.
    job_id          bigint,
    -- In welchem Modus des Zugangs übermittelt wurde. Ein im Testmodus
    -- "versendeter" Brief ist nie bei einem Mieter angekommen, und das
    -- muss man ihm später noch ansehen.
    modus           text CHECK (modus IN ('test','live')),
    kosten          numeric(10,2),
    lxp_status      text,
    sendungsnummer  text,
    zustellstatus   text,
    fehler          text,

    angelegt_am     timestamptz NOT NULL DEFAULT now(),
    angelegt_von    text,
    freigegeben_am  timestamptz,
    freigegeben_von text,
    uebermittelt_am timestamptz,
    geprueft_am     timestamptz,

    -- Kein Auftrag ohne Freigabe, auch nicht durch einen Programmfehler.
    CONSTRAINT brief_auftrag_braucht_freigabe
        CHECK (job_id IS NULL
               OR (freigegeben_am IS NOT NULL AND freigegeben_von IS NOT NULL))
);

CREATE INDEX IF NOT EXISTS brief_status_idx ON brief (status, angelegt_am DESC);
CREATE INDEX IF NOT EXISTS brief_mv_idx     ON brief (mietverhaeltnis_id);
CREATE INDEX IF NOT EXISTS brief_vorgang_idx ON brief (vorgang_id);

CREATE UNIQUE INDEX IF NOT EXISTS brief_job_eindeutig
    ON brief (mandant_id, job_id) WHERE job_id IS NOT NULL;

-- Dieselbe Datei geht nur einmal verbindlich hinaus. Wer denselben Brief
-- wirklich zweimal schicken will, verwirft ihn nicht, sondern lädt ihn
-- neu hoch -- und hat das damit bewusst getan.
CREATE UNIQUE INDEX IF NOT EXISTS brief_einmal_live
    ON brief (mandant_id, inhalt_hash)
    WHERE modus = 'live'
      AND status IN ('wird_uebermittelt','uebermittelt','versendet','zugestellt');

DO $$
DECLARE r record;
BEGIN
    FOR r IN SELECT * FROM (VALUES
      ('vorgang','vorgang_id_mandant_key', 'UNIQUE (id, mandant_id)'),
      ('brief','brief_vorgang_fk',
       'FOREIGN KEY (vorgang_id, mandant_id)
        REFERENCES vorgang (id, mandant_id) ON DELETE SET NULL (vorgang_id)'),
      ('brief','brief_mv_fk',
       'FOREIGN KEY (mietverhaeltnis_id, mandant_id)
        REFERENCES mietverhaeltnis (id, mandant_id) ON DELETE SET NULL (mietverhaeltnis_id)'),
      ('brief','brief_nachricht_fk',
       'FOREIGN KEY (nachricht_id, mandant_id)
        REFERENCES nachricht (id, mandant_id) ON DELETE SET NULL (nachricht_id)')
    ) AS v(tab, name, def) LOOP
        IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = r.name) THEN
            EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s',
                           r.tab, r.name, r.def);
        END IF;
    END LOOP;
END $$;

ALTER TABLE brief ENABLE ROW LEVEL SECURITY;
ALTER TABLE brief FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS brief_mandant ON brief;
CREATE POLICY brief_mandant ON brief
    USING (mandant_id = aktueller_mandant())
    WITH CHECK (mandant_id = aktueller_mandant());
GRANT SELECT, INSERT, UPDATE ON brief TO stig_app;

COMMIT;
