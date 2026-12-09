#!/usr/bin/env bash
# Doppelt gelieferte Kontobuchungen aus dem Bestand entfernen (db/045).
#
#   MODUS=probe ./dubletten.sh        zählt nur, ändert nichts (Vorgabe)
#   MODUS=ausfuehren ./dubletten.sh   sichert zuerst die ganze Datenbank,
#                                     dann Bereinigung in einer Transaktion
#
#   MODUS=einzeln-probe ENTFAELLT=<id> ./dubletten.sh
#   MODUS=einzeln       ENTFAELLT=<id> ./dubletten.sh
#       Eine einzelne Doppelbuchung, die die Regel oben nicht erkennt (z. B.
#       dieselbe Kartenzahlung einmal mit Händlername und einmal mit dem
#       Ort des Terminals). Entfernt wird sie nur, wenn es genau EINE andere
#       Buchung mit gleichem Konto, Tag und Betrag gibt und an ihr selbst
#       nichts hängt (keine Zuordnung, kein Beleg, kein Vermerk). "einzeln"
#       sichert vorher die ganze Datenbank.
#
# Ausgegeben werden nur Zahlen -- keine Namen, keine Beträge einzelner
# Buchungen. Das Protokoll steht in GitHub Actions, und das Repository ist
# öffentlich.
#
# Gestartet über .github/workflows/dubletten.yml, von Hand.
set -euo pipefail
cd "$(dirname "$0")"

[ -f .env ] || { echo "Keine .env vorhanden."; exit 1; }
hole() { sed -n "s/^$1=//p" .env | head -n1; }
: > leer.env
for V in $(grep -oE '\$\{[A-Z_][A-Z0-9_]*' compose.yaml | sed 's/^\${//' | sort -u); do
  export "$V=$(hole "$V")"
done

psql_stig() {
  docker compose --env-file leer.env \
    exec -T -e PGPASSWORD="$DB_PASSWORT" db \
    psql -v ON_ERROR_STOP=1 -U stig -d stig "$@"
}

MODUS="${MODUS:-probe}"
case "$MODUS" in probe|ausfuehren|einzeln-probe|einzeln) ;;
  *) echo "MODUS: probe, ausfuehren, einzeln-probe oder einzeln"; exit 1;; esac

sichern() {
  mkdir -p sicherungen
  DATEI="sicherungen/vor-$1-$(date +%Y%m%d-%H%M%S).sql.gz"
  echo "Sichere die Datenbank nach $DATEI ..."
  docker compose --env-file leer.env exec -T -e PGPASSWORD="$DB_PASSWORT" db \
    pg_dump -U stig -d stig | gzip > "$DATEI"
  [ "$(gzip -dc "$DATEI" | head -c 100000 | wc -c)" -gt 1000 ] \
    || { echo "Sicherung ist leer -- Abbruch, nichts geändert."; exit 1; }
  echo "Sicherung: $(du -h "$DATEI" | cut -f1)"
}

if [ "$MODUS" = "einzeln-probe" ] || [ "$MODUS" = "einzeln" ]; then
  ENTFAELLT="${ENTFAELLT:-}"
  [[ "$ENTFAELLT" =~ ^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$ ]] \
    || { echo "ENTFAELLT muss die ID einer Buchung sein."; exit 1; }
  if [ "$MODUS" = "einzeln" ]; then sichern einzeln; ENDE="COMMIT"; else ENDE="ROLLBACK"; fi

  psql_stig <<SQL
BEGIN;
CREATE TEMP TABLE paar ON COMMIT DROP AS
  SELECT w.id AS weg, k.id AS bleibt
    FROM buchung w
    JOIN buchung k
      ON k.konto_id = w.konto_id
     AND k.buchungstag = w.buchungstag
     AND k.betrag = w.betrag
     AND k.id <> w.id
   WHERE w.id = '$ENTFAELLT'::uuid;
\echo 'Buchung vorhanden (muss 1 sein):'
SELECT count(*) FROM buchung WHERE id = '$ENTFAELLT'::uuid;
\echo 'Zwillinge mit gleichem Konto, Tag und Betrag (muss 1 sein):'
SELECT count(*) FROM paar;
DO \$\$
BEGIN
  IF (SELECT count(*) FROM paar) <> 1 THEN
    RAISE EXCEPTION 'Kein eindeutiger Zwilling -- nichts geändert.';
  END IF;
  IF EXISTS (SELECT 1 FROM zuordnung z JOIN paar p ON z.buchung_id = p.weg)
     OR EXISTS (SELECT 1 FROM belegbuchung bb JOIN paar p ON bb.buchung_id = p.weg)
     OR EXISTS (SELECT 1 FROM buchung b JOIN paar p ON b.id = p.weg
                 WHERE b.beleg_nicht_noetig) THEN
    RAISE EXCEPTION 'An der Buchung hängt eine Zuordnung, ein Beleg oder ein Vermerk -- nichts geändert.';
  END IF;
END
\$\$;
\echo 'Buchungen vorher:'
SELECT count(*) FROM buchung;
DELETE FROM buchung WHERE id IN (SELECT weg FROM paar);
\echo 'Buchungen nachher:'
SELECT count(*) FROM buchung;
$ENDE;
SQL
  echo "DUBLETTEN-VOLLSTAENDIG"
  exit 0
fi

if [ "$MODUS" = "ausfuehren" ]; then
  sichern dubletten
  ENDE="COMMIT"
  AUSFUEHREN="true"
else
  ENDE="ROLLBACK"
  AUSFUEHREN="false"
fi

psql_stig <<SQL
BEGIN;
\echo 'Buchungen vorher:'
SELECT count(*) FROM buchung;
\echo 'Paare je Monat (jüngere Hälfte):'
SELECT to_char(b.buchungstag, 'YYYY-MM') AS monat, count(*) AS paare
  FROM doppelte_buchungen(NULL) d JOIN buchung b ON b.id = d.entfaellt
 GROUP BY 1 ORDER BY 1;
\echo 'Bereinigung:'
SELECT * FROM bereinige_doppelbuchungen($AUSFUEHREN);
\echo 'Buchungen nachher:'
SELECT count(*) FROM buchung;
\echo 'Verbleibende Paare (muss 0 sein, wenn ausgeführt):'
SELECT count(*) FROM doppelte_buchungen(NULL);
$ENDE;
SQL

echo "DUBLETTEN-VOLLSTAENDIG"
