-- Wünsche: Weiterentwicklung aus der Verwaltung heraus anstoßen
--
-- Stephan am 01.12.2026: "Kann man sogar Weiterentwicklungen über eine in
-- der Software enthaltenen KI anstoßen?"
--
-- Ein Wunsch wird im Portal aufgeschrieben und als Aufgabe an GitHub
-- übergeben. Dort baut die KI (Claude Code) die Änderung auf einem eigenen
-- Zweig, die bestehende Prüfung läuft (Typen, Tests, Programmbau,
-- Migrationen), und es entsteht ein Pull Request. Übernommen wird er nur
-- per Klick im Portal -- und nur, wenn die Prüfung grün ist. Danach spielt
-- der bestehende Weg ein (.github/workflows/einspielen.yml).
--
-- Diese Tabelle merkt sich nur, welcher Wunsch zu welcher Aufgabe und
-- welchem Pull Request gehört. Der Zustand selbst wird bei GitHub gelesen.

BEGIN;

CREATE TABLE IF NOT EXISTS wunsch (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    mandant_id      uuid NOT NULL REFERENCES mandant(id) ON DELETE CASCADE
                         DEFAULT aktueller_mandant(),
    titel           text NOT NULL CHECK (length(titel) BETWEEN 3 AND 140),
    beschreibung    text NOT NULL CHECK (length(beschreibung) BETWEEN 10 AND 8000),
    status          text NOT NULL DEFAULT 'eingereicht'
                    CHECK (status IN ('eingereicht','in_arbeit','zur_pruefung',
                                      'uebernommen','verworfen','fehler')),
    issue_nummer    integer,
    pr_nummer       integer,
    pr_url          text,
    hinweis         text,
    angelegt_von    text NOT NULL,
    angelegt_am     timestamptz NOT NULL DEFAULT now(),
    aktualisiert_am timestamptz NOT NULL DEFAULT now(),
    entschieden_von text,
    entschieden_am  timestamptz
);

CREATE INDEX IF NOT EXISTS wunsch_mandant_idx ON wunsch (mandant_id, angelegt_am DESC);

ALTER TABLE wunsch ENABLE ROW LEVEL SECURITY;
ALTER TABLE wunsch FORCE  ROW LEVEL SECURITY;
DROP POLICY IF EXISTS wunsch_mandant ON wunsch;
CREATE POLICY wunsch_mandant ON wunsch
    USING (mandant_id = aktueller_mandant())
    WITH CHECK (mandant_id = aktueller_mandant());
GRANT SELECT, INSERT, UPDATE ON wunsch TO stig_app;

COMMIT;
