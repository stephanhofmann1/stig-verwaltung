-- Versandte Briefe in den Akten
--
-- WARUM
--
-- Bis hierher lag ein versandter Brief nur auf /briefe und als Datei in
-- der eigenen Ablage der Briefe. In den Akten, auf der Seite des
-- Mietverhältnisses und in der Suche kam er nicht vor -- nur Briefe aus
-- dem Mahnwesen hingen über den Vorgang irgendwo an.
--
-- Stephan am 08.12.2026, nach den ersten beiden Briefen (Kautionen
-- Awolin und Biskup): "Wo werden versandte Briefe abgelegt? Das muss
-- super integrativ ins gesamte Portal sein."
--
-- WAS SICH ÄNDERT
--
--   brief.dokument_id  Das Dokument in den Akten, das zu diesem Brief
--                      gehört. Angelegt, sobald der Brief verbindlich
--                      übermittelt ist (lib/briefe.ts, legeBriefInAkten).
--                      Ein Entwurf kommt nicht in die Akten -- er ist
--                      nichts, was jemand bekommen hat.
--
--   dokument.quelle    Neuer Wert 'postausgang'. Daran erkennt die Akte,
--                      dass das Dokument ein eigener, versandter Brief ist
--                      und kein eingegangenes Schreiben.
--
-- Zusammengesetzter Fremdschlüssel wie in db/029 und db/044: RLS prüft
-- das Verweisziel nicht, der Mandant muss deshalb im Schlüssel stehen.

BEGIN;

ALTER TABLE brief ADD COLUMN IF NOT EXISTS dokument_id uuid;

DO $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'brief_dokument_fk') THEN
        ALTER TABLE brief ADD CONSTRAINT brief_dokument_fk
            FOREIGN KEY (dokument_id, mandant_id)
            REFERENCES dokument (id, mandant_id) ON DELETE SET NULL (dokument_id);
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS brief_dokument_idx ON brief (dokument_id);

ALTER TABLE dokument DROP CONSTRAINT IF EXISTS dokument_quelle_check;
ALTER TABLE dokument ADD CONSTRAINT dokument_quelle_check
    CHECK (quelle IN ('upload','posteingang','import','mail','postausgang'));

COMMIT;
