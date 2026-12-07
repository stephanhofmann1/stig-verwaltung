#!/usr/bin/env bash
# Doppelt gelieferte Kontobuchungen aus dem Bestand entfernen (db/045).
#
#   MODUS=probe ./dubletten.sh        zählt nur, ändert nichts (Vorgabe)
#   MODUS=ausfuehren ./dubletten.sh   sichert zuerst die ganze Datenbank,
#                                     dann Bereinigung in einer Transaktion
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
case "$MODUS" in probe|ausfuehren) ;; *) echo "MODUS: probe oder ausfuehren"; exit 1;; esac

if [ "$MODUS" = "ausfuehren" ]; then
  mkdir -p sicherungen
  DATEI="sicherungen/vor-dubletten-$(date +%Y%m%d-%H%M%S).sql.gz"
  echo "Sichere die Datenbank nach $DATEI ..."
  docker compose --env-file leer.env exec -T -e PGPASSWORD="$DB_PASSWORT" db \
    pg_dump -U stig -d stig | gzip > "$DATEI"
  [ "$(gzip -dc "$DATEI" | head -c 100000 | wc -c)" -gt 1000 ] \
    || { echo "Sicherung ist leer -- Abbruch, nichts geändert."; exit 1; }
  echo "Sicherung: $(du -h "$DATEI" | cut -f1)"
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
