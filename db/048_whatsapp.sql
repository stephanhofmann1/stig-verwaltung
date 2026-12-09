-- WhatsApp über die Cloud API von Meta (09.12.2026)
--
-- WARUM
--
-- Stephan am 09.12.2026: Die Verwaltung bekommt eine eigene WhatsApp-
-- Nummer, und die Nachrichten laufen ins Portal -- als Vorgang, mit
-- Entwurf der KI und Versand erst nach Freigabe. Bisher lief WhatsApp
-- über sein privates Telefon an der Verwaltung vorbei.
--
-- WAS DAZUKOMMT
--
-- nachricht.kanal ('email' | 'whatsapp') und nachricht.extern_id gibt es
-- seit db/002. Für WhatsApp fehlen die Telefonnummern und die Zustellung:
--
--   von_telefon   Absender einer eingehenden WhatsApp, E.164 ('+49151…')
--   an_telefon    Empfänger eines WhatsApp-Entwurfs. Eigene Spalte statt
--                 an_emails: Eine Telefonnummer in einem Mailfeld würde
--                 früher oder später als Mailadresse benutzt.
--   zustellung    Was Meta über die gesendete Nachricht meldet. NULL heißt:
--                 noch keine Meldung. Bleibt das Stunden so, kommt der
--                 Webhook nicht an -- das prüft der Lagebericht.
--
-- extern_id trägt bei WhatsApp die Kennung von Meta (wamid…). Der
-- eindeutige Index aus db/002 (kanal, extern_id) verhindert, dass eine
-- Nachricht, die Meta zweimal zustellt, zweimal im Vorgang steht.
BEGIN;

ALTER TABLE nachricht
    ADD COLUMN IF NOT EXISTS von_telefon        text,
    ADD COLUMN IF NOT EXISTS an_telefon         text,
    ADD COLUMN IF NOT EXISTS zustellung         text
        CHECK (zustellung IN ('gesendet','zugestellt','gelesen','fehlgeschlagen')),
    ADD COLUMN IF NOT EXISTS zustellung_am      timestamptz,
    ADD COLUMN IF NOT EXISTS zustellung_fehler  text;

COMMIT;
