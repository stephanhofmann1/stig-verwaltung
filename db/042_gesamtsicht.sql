-- Gesamtsicht: über mehrere Bereiche hinweg lesen
--
-- WARUM
--
-- Mannheim gehört Stephan privat, Westanlage 9 und Ludwigshafen der STIG
-- eGbR. Igor soll Mannheim nicht sehen -- also zwei Mandanten. Stephan
-- leitet aber Dinge, die über beide gehen: die Steuer, Rückfragen der
-- Bank, den Blick auf alle Fristen. Stephan am 02.12.2026: "Ich brauche
-- trotzdem eine Gesamtsicht, um übergreifende Projekte zu leiten."
--
-- WIE
--
-- Neben jede bestehende Mandanten-Policy tritt eine zweite, NUR FÜR SELECT:
-- Lesen darf, wer die Zeile über lese_mandanten() freigegeben bekommt. Die
-- Liste setzt die Anwendung je Transaktion (SET LOCAL app.mandanten) --
-- und zwar ausschließlich aus zugaenge_fuer() (db/035), also aus dem, was
-- die Datenbank selbst diesem Konto freigegeben hat, nie aus der Anfrage.
--
-- Schreiben bleibt, wie es war: Die bestehende Policy (FOR ALL) verlangt
-- für INSERT, UPDATE und DELETE weiter mandant_id = aktueller_mandant().
-- Zusätzlich läuft jede Transaktion in der Gesamtsicht READ ONLY
-- (lib/db.ts). Zwei Sperren, damit nichts Privates in die eGbR rutscht --
-- und nichts aus der eGbR verändert wird, während man "nur schaut".
--
-- NICHT IN DER GESAMTSICHT
--
--   mandant          Viele Abfragen erwarten genau eine Zeile (Absender,
--                    Notaus, Betreiber). Die bleibt die des aktiven.
--   benutzer         Konten und Passwort-Hashes eines anderen Bereichs.
--   mieter_zugang    Einmal-Anmeldungen der Mieter.
--   fints_zugang     Die verschlüsselte Banking-PIN.
--   postfach, mahnwesen_freigabe, autonomie
--                    Einstellungen je Mandant, die als "eine Zeile oder
--                    keine" gelesen werden. Zwei Zeilen hießen dort etwas
--                    Falsches (z. B. "Mahnwesen freigegeben").
--
-- Neue Tabellen bekommen ihre Gesamtsicht-Policy mit
-- SELECT richte_gesamtsicht_ein(); am Ende ihrer Migration.

BEGIN;

SET LOCAL client_min_messages = warning;

CREATE OR REPLACE FUNCTION lese_mandanten() RETURNS uuid[]
LANGUAGE sql STABLE AS $$
    SELECT coalesce(
        string_to_array(nullif(current_setting('app.mandanten', true), ''), ',')::uuid[],
        '{}'::uuid[]);
$$;

COMMENT ON FUNCTION lese_mandanten() IS
    'Mandanten, die in dieser Transaktion zusaetzlich GELESEN werden duerfen '
    '(Gesamtsicht). Gesetzt von lib/db.ts aus zugaenge_fuer(). Leer = keine.';

CREATE OR REPLACE FUNCTION richte_gesamtsicht_ein() RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
    r record;
    n integer := 0;
BEGIN
    FOR r IN
        SELECT c.relname
          FROM pg_class c
          JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'mandant_id' AND NOT a.attisdropped
         WHERE c.relkind = 'r'
           AND c.relnamespace = 'public'::regnamespace
           AND c.relrowsecurity
           AND c.relname NOT IN ('mandant', 'benutzer', 'benutzer_zugang', 'mieter_zugang', 'fints_zugang',
                                 'postfach', 'mahnwesen_freigabe', 'autonomie')
         ORDER BY c.relname
    LOOP
        EXECUTE format('DROP POLICY IF EXISTS %I ON %I', r.relname || '_gesamtsicht', r.relname);
        EXECUTE format(
            'CREATE POLICY %I ON %I FOR SELECT USING (mandant_id = ANY (lese_mandanten()))',
            r.relname || '_gesamtsicht', r.relname);
        n := n + 1;
    END LOOP;
    RETURN n;
END $$;

SELECT richte_gesamtsicht_ein();

-- Nur der Migrationslauf richtet Policies ein, nicht die Anwendung.
REVOKE ALL ON FUNCTION richte_gesamtsicht_ein() FROM PUBLIC;

COMMIT;
