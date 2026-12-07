-- Doppelte Kontobuchungen erkennen und Eingänge einordnen, die keine Miete sind
--
-- ANLASS
--
-- Am 07.12.2026 standen rund 80 Bewegungen aus September und Oktober 2026
-- doppelt in der Datenbank. Dieselben Umsätze waren einmal als CSV-Export
-- und einmal über die Bankanbindung (FinTS) gekommen. Die Bank liefert den
-- Verwendungszweck dabei nicht zeichengleich: Mal mit Zeilenumbruch statt
-- Leerzeichen, mal mit einem Zusatz wie "DAUERAUFTRAG",
-- "ECHTZEIT-ÜBERWEISUNG" oder "GUTSCHRIFT ÜBER ...". Der Fingerabdruck
-- (Tag, Betrag, Absender, Zweck) war deshalb ein anderer, und der Schutz
-- gegen Doppelimport griff nicht.
--
-- Die Folge war nicht nur ein aufgeblähtes Journal. Bei acht Mietern waren
-- beide Kopien einer Mietzahlung einer Sollstellung zugeordnet -- sie
-- standen um eine Monatsmiete besser da, als sie sind.
--
-- WAS ALS DOPPELT GILT
--
-- Zwei Buchungen desselben Kontos mit gleichem Buchungstag und Betrag,
-- deren Absender in den ersten zehn Buchstaben übereinstimmt und deren
-- Verwendungszweck nach dem Bereinigen gleich ist oder einer der Anfang
-- des anderen (mindestens acht Zeichen) -- UND die aus verschiedenen
-- Einlieferungen stammen.
--
-- Die letzte Bedingung ist die wichtige. Überweist ein Mieter zwei
-- Monatsmieten am selben Tag mit demselben Text, sind das zwei Zahlungen.
-- Sie kommen aber in derselben Einlieferung an (gleicher Export, gleicher
-- Abruf) und damit mit demselben importiert_am -- jede Einlieferung läuft
-- in einer Transaktion, now() ist darin fest. Eine Dublette dagegen
-- entsteht nur, wenn derselbe Umsatz ein zweites Mal geliefert wird.
--
-- WIE ES BENUTZT WIRD
--
-- * doppelte_buchungen(seit): Paare (bleibt, entfaellt). Mit `seit` nur
--   Paare, deren jüngere Hälfte ab diesem Zeitpunkt eingeliefert wurde.
--   Jeder Import ruft das am Ende seiner Transaktion mit now() auf und
--   streicht, was er gerade doppelt angelegt hat -- die ältere Buchung mit
--   ihren Zuordnungen bleibt unberührt.
-- * bereinige_doppelbuchungen(ausfuehren): einmalige Bereinigung des
--   Bestands. Behalten wird die früher gelieferte Hälfte; was nur an der
--   späteren hängt (Zuordnung, Beleg, Vermerk), wird herübergenommen. Hängt an beiden eine Zuordnung, entfällt die der
--   wegfallenden Hälfte -- das ist genau die Doppelzählung.

BEGIN;

-- --- Vergleichsform --------------------------------------------------------

CREATE OR REPLACE FUNCTION buchung_vergleichsform(t text)
RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT regexp_replace(
           regexp_replace(
             upper(coalesce(t, '')),
             'DAUERAUFTRAG|ECHTZEIT[- ]?(UEBERWEISUNG|ÜBERWEISUNG|GUTSCHRIFT)|GUTSCHRIFT (UEBER|ÜBER).*$',
             '', 'g'),
           '[^A-Z0-9]', '', 'g')
$$;

CREATE OR REPLACE FUNCTION buchung_zweck_passt(a text, b text)
RETURNS boolean
LANGUAGE sql IMMUTABLE PARALLEL SAFE AS $$
  SELECT x = y
      OR (least(length(x), length(y)) >= 8
          AND left(x, least(length(x), length(y), 40))
            = left(y, least(length(x), length(y), 40)))
    FROM (SELECT buchung_vergleichsform(a) AS x,
                 buchung_vergleichsform(b) AS y) v
$$;

-- --- Paare finden ----------------------------------------------------------

CREATE OR REPLACE FUNCTION doppelte_buchungen(seit timestamptz DEFAULT NULL)
RETURNS TABLE (bleibt uuid, entfaellt uuid)
LANGUAGE plpgsql STABLE AS $$
DECLARE
  r record;
  vergeben uuid[] := '{}';
BEGIN
  FOR r IN
    SELECT a.id AS alt, n.id AS neu
      FROM buchung a
      JOIN buchung n
        ON n.konto_id = a.konto_id
       AND n.buchungstag = a.buchungstag
       AND n.betrag = a.betrag
       AND n.id <> a.id
       AND (a.importiert_am, a.id) < (n.importiert_am, n.id)
       AND a.importiert_am <> n.importiert_am
     WHERE left(buchung_vergleichsform(a.absender), 10)
         = left(buchung_vergleichsform(n.absender), 10)
       AND buchung_zweck_passt(a.verwendungszweck, n.verwendungszweck)
       AND (seit IS NULL OR n.importiert_am >= seit)
     ORDER BY n.importiert_am, n.id, a.importiert_am, a.id
  LOOP
    CONTINUE WHEN r.alt = ANY (vergeben) OR r.neu = ANY (vergeben);
    vergeben := vergeben || r.alt || r.neu;
    bleibt := r.alt;
    entfaellt := r.neu;
    RETURN NEXT;
  END LOOP;
END
$$;

-- --- Bestand bereinigen ----------------------------------------------------

CREATE OR REPLACE FUNCTION bereinige_doppelbuchungen(ausfuehren boolean)
RETURNS TABLE (
  paare                integer,
  zuordnung_doppelt    integer,
  zuordnung_uebernommen integer,
  beleg_uebernommen    integer,
  vermerk_uebernommen  integer,
  summe_eingang        numeric,
  summe_ausgang        numeric
)
LANGUAGE plpgsql AS $$
DECLARE
  p record;
  behalten uuid;
  weg uuid;
BEGIN
  paare := 0; zuordnung_doppelt := 0; zuordnung_uebernommen := 0;
  beleg_uebernommen := 0; vermerk_uebernommen := 0;
  summe_eingang := 0; summe_ausgang := 0;

  FOR p IN SELECT * FROM doppelte_buchungen(NULL) LOOP
    -- Behalten wird immer die früher gelieferte Hälfte. Hinge es davon
    -- ab, woran schon etwas hängt, könnte nach dem Löschen der älteren
    -- Kopie deren echter Zwilling aus derselben Lieferung (zwei gleiche
    -- Zahlungen an einem Tag) mit der neueren ein neues "Paar" bilden.
    -- Was nur an der neueren hängt, wird deshalb herübergenommen.
    behalten := p.bleibt;
    weg := p.entfaellt;

    paare := paare + 1;
    SELECT summe_eingang + greatest(b.betrag, 0), summe_ausgang + least(b.betrag, 0)
      INTO summe_eingang, summe_ausgang
      FROM buchung b WHERE b.id = weg;

    -- Zuordnungen: an beiden = Doppelzählung, die der wegfallenden entfällt.
    -- Nur an der wegfallenden = herübernehmen.
    IF EXISTS (SELECT 1 FROM zuordnung WHERE buchung_id = weg) THEN
      IF EXISTS (SELECT 1 FROM zuordnung WHERE buchung_id = behalten) THEN
        zuordnung_doppelt := zuordnung_doppelt + 1;
      ELSE
        zuordnung_uebernommen := zuordnung_uebernommen + 1;
        IF ausfuehren THEN
          UPDATE zuordnung SET buchung_id = behalten WHERE buchung_id = weg;
        END IF;
      END IF;
    END IF;

    IF EXISTS (SELECT 1 FROM belegbuchung WHERE buchung_id = weg)
       AND NOT EXISTS (SELECT 1 FROM belegbuchung WHERE buchung_id = behalten) THEN
      beleg_uebernommen := beleg_uebernommen + 1;
      IF ausfuehren THEN
        UPDATE belegbuchung SET buchung_id = behalten WHERE buchung_id = weg;
      END IF;
    END IF;

    IF (SELECT beleg_nicht_noetig FROM buchung WHERE id = weg)
       AND NOT (SELECT beleg_nicht_noetig FROM buchung WHERE id = behalten) THEN
      vermerk_uebernommen := vermerk_uebernommen + 1;
      IF ausfuehren THEN
        UPDATE buchung k
           SET beleg_nicht_noetig = true,
               beleg_vermerk = (SELECT beleg_vermerk FROM buchung WHERE id = weg)
         WHERE k.id = behalten;
      END IF;
    END IF;

    IF ausfuehren THEN
      DELETE FROM buchung WHERE id = weg;   -- Rest fällt per CASCADE
    END IF;
  END LOOP;

  RETURN NEXT;
END
$$;

REVOKE ALL ON FUNCTION bereinige_doppelbuchungen(boolean) FROM PUBLIC;

-- --- Eingänge, die keine Miete sind -----------------------------------------
--
-- Die Mahnfreigabe verlangt zu Recht, dass kein Eingang unbesehen liegt:
-- Jeder unzugeordnete Eingang kann eine Miete sein, die dann als Rückstand
-- gilt. Kautionen, Darlehen, Einlagen der Gesellschafter oder
-- Rückerstattungen sind aber keine Miete und lassen sich keiner
-- Sollstellung zuordnen. Bisher blieben sie für immer "offen" und hielten
-- das Mahnwesen gesperrt. Jetzt werden sie eingeordnet -- mit Art und
-- Vermerk, damit später nachvollziehbar bleibt, warum.

ALTER TABLE buchung
    ADD COLUMN einnahme_art     text
        CHECK (einnahme_art IN ('kaution', 'darlehen', 'einlage', 'umbuchung',
                                'erstattung', 'miete_ohne_soll', 'sonstiges')),
    ADD COLUMN einnahme_vermerk text,
    ADD CONSTRAINT buchung_einnahme_vermerk_noetig
        CHECK (einnahme_art IS NULL OR length(trim(coalesce(einnahme_vermerk, ''))) > 0);

COMMIT;
