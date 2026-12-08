-- Miethistorie mit Belegen
--
-- Eine Mietanpassung (db/022) sagt, welcher Betrag ab wann galt. Woher sie
-- kommt, stand bisher nur als Text in `beleg` -- "Mieterhöhung vom
-- 11.04.2025". Das Schreiben selbst liegt seit dem 06.12.2026 in den Akten.
-- Jetzt zeigt die Anpassung direkt darauf: Wer wissen will, warum ab Mai
-- 2025 ein anderer Betrag gilt, öffnet das Schreiben mit einem Klick.
--
-- ON DELETE SET NULL: Verschwindet das Dokument aus den Akten, bleibt die
-- Anpassung gültig -- sie verliert nur ihren Verweis, der Text in `beleg`
-- bleibt. Eine Miete darf nicht davon abhängen, ob eine Datei noch da ist.
--
-- Dazu ein weiterer Grund, warum ein Eingang keine Miete ist: das
-- Guthaben. Ein Mieter zahlt freiwillig jeden Monat mehr, als er schuldet,
-- und lässt es stehen. Das ist keine Miete, keine Kaution und keine
-- Erstattung, sondern Geld des Mieters, das er zurückverlangen kann.

BEGIN;

ALTER TABLE mietanpassung
    ADD COLUMN IF NOT EXISTS dokument_id uuid REFERENCES dokument(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS mietanpassung_dokument_idx ON mietanpassung (dokument_id);

ALTER TABLE buchung DROP CONSTRAINT IF EXISTS buchung_einnahme_art_check;
ALTER TABLE buchung ADD CONSTRAINT buchung_einnahme_art_check
    CHECK (einnahme_art IN ('kaution', 'darlehen', 'einlage', 'umbuchung',
                            'erstattung', 'miete_ohne_soll', 'guthaben',
                            'sonstiges'));

COMMIT;
