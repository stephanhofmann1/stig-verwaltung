-- Einstellungen in der Verwaltung statt in der .env
--
-- WARUM
--
-- Postfach, Versand, Absender, Empfänger des Lageberichts, KI-Schlüssel
-- und Modell standen bisher in der .env auf dem Server. Ändern ging nur
-- per SSH -- in der Praxis: über Claude. Stephan am 01.12.2026: "Alle
-- Einstellungen müssen dort anpassbar sein und nicht über Claude."
--
-- WAS HIER STEHT UND WAS NICHT
--
-- Hier stehen die Werte, die der Betrieb braucht und die sich ändern
-- (lib/einstellungen.ts führt die Liste). NICHT hier, und das bleibt so:
-- das Datenbankpasswort, der Sitzungsschlüssel und der Hauptschlüssel, mit
-- dem die geheimen Werte dieser Tabelle verschlüsselt sind. Wer die
-- Datenbank lesen kann, soll damit nicht auch den Schlüssel zu ihr haben.
--
-- WER ÄNDERN DARF
--
-- Die Werte gelten für die ganze Installation, nicht je Mandant -- es ist
-- ein Postfach, ein Server, ein KI-Schlüssel. Ändern darf deshalb nur der
-- Betreiber: der Mandant mit betreiber = true. Kommt ein Kunde dazu, sieht
-- er diese Seite nicht.
--
-- Keine Zeilensicherheit auf systemeinstellung: Die Werte werden beim
-- Start gelesen, bevor es eine Sitzung gibt. Die Grenze zieht die
-- Anwendung (lib/einstellungen.ts: darfEinstellen).

BEGIN;

ALTER TABLE mandant ADD COLUMN IF NOT EXISTS betreiber boolean NOT NULL DEFAULT false;
COMMENT ON COLUMN mandant.betreiber IS
    'Betreiber der Installation: darf die Systemeinstellungen aendern.';

-- Der erste Mandant ist der Betreiber -- es ist die STIG.
UPDATE mandant SET betreiber = true
 WHERE kuerzel = 'stig'
   AND NOT EXISTS (SELECT 1 FROM mandant WHERE betreiber);

CREATE TABLE IF NOT EXISTS systemeinstellung (
    schluessel    text PRIMARY KEY CHECK (schluessel ~ '^[A-Z][A-Z0-9_]{1,63}$'),
    -- Genau eines von beiden: Klartext für Gewöhnliches, verschlüsselt
    -- (AES-256-GCM, lib/fints/geheimnis.ts) für Passwörter und Schlüssel.
    wert          text,
    wert_geheim   bytea,
    geaendert_von text NOT NULL,
    geaendert_am  timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT systemeinstellung_ein_wert
        CHECK ((wert IS NULL) <> (wert_geheim IS NULL))
);

-- Wer wann was geändert hat. Ohne die Werte: Ein Protokoll, in dem ein
-- Passwort im Klartext steht, wäre das Leck, gegen das die
-- Verschlüsselung oben steht.
CREATE TABLE IF NOT EXISTS systemeinstellung_protokoll (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    schluessel  text NOT NULL,
    aktion      text NOT NULL CHECK (aktion IN ('gesetzt','entfernt')),
    wer         text NOT NULL,
    wann        timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON systemeinstellung TO stig_app;
GRANT SELECT, INSERT ON systemeinstellung_protokoll TO stig_app;

COMMIT;
