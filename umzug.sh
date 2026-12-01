#!/usr/bin/env bash
# Ein Haus samt allem, was dazugehört, in einen anderen Mandanten umziehen.
#
#   OBJEKT="Augartenstraße 91" ZIEL_NAME="Stephan Hofmann (privat)" \
#   ZIEL_KUERZEL="hofmann" ZUGANG_FUER="stephan" MODUS=probe ./umzug.sh
#
# MODUS=probe        zählt, meldet Konflikte, ändert nichts (Vorgabe)
# MODUS=ausfuehren   sichert zuerst die ganze Datenbank, dann Umzug
#
# Läuft als Superuser "stig": Der Umzug arbeitet über die Grenze zweier
# Mandanten hinweg und setzt dafür kurz die Fremdschlüssel-Prüfung aus
# (db/043, dort auch die Nachprüfung). Die Anwendung kann das nicht.
#
# Gestartet wird es über .github/workflows/umzug.yml -- von Hand, mit
# Eingaben. So steht jeder Umzug mit Datum und Ausgabe in GitHub.
set -euo pipefail
cd "$(dirname "$0")"

[ -f .env ] || { echo "Keine .env vorhanden."; exit 1; }
hole() { sed -n "s/^$1=//p" .env | head -n1; }
: > leer.env
# Compose prüft beim Aufruf ALLE Werte aus compose.yaml, nicht nur die,
# die dieser Befehl braucht. Darum wie in migrieren.sh: die Liste aus der
# compose.yaml lesen, nicht von Hand pflegen (erster Probelauf am
# 02.12.2026 scheiterte an SITZUNG_GEHEIMNIS, bevor er etwas tat).
for V in $(grep -oE '\$\{[A-Z_][A-Z0-9_]*' compose.yaml | sed 's/^\${//' | sort -u); do
  export "$V=$(hole "$V")"
done

psql_stig() {
  docker compose --env-file leer.env \
    exec -T -e PGPASSWORD="$DB_PASSWORT" db \
    psql -v ON_ERROR_STOP=1 -U stig -d stig "$@"
}
sicher() { printf '%s' "$1" | sed "s/'/''/g"; }

: "${OBJEKT:?OBJEKT fehlt}"
: "${ZIEL_NAME:?ZIEL_NAME fehlt}"
: "${ZIEL_KUERZEL:?ZIEL_KUERZEL fehlt}"
: "${ZUGANG_FUER:?ZUGANG_FUER fehlt}"
MODUS="${MODUS:-probe}"

printf '%s' "$ZIEL_KUERZEL" | grep -Eq '^[a-z0-9-]{2,20}$' \
  || { echo "Kuerzel: 2-20 Zeichen, nur Kleinbuchstaben, Ziffern, Bindestrich."; exit 1; }

ANZAHL=$(psql_stig -tAc "SELECT count(*) FROM objekt WHERE name = '$(sicher "$OBJEKT")'")
[ "$ANZAHL" = "1" ] || { echo "Objekt \"$OBJEKT\" nicht eindeutig gefunden ($ANZAHL Treffer)."; exit 1; }

if [ "$MODUS" = "ausfuehren" ]; then
  mkdir -p sicherungen
  DATEI="sicherungen/vor-umzug-$(date +%Y%m%d-%H%M%S).sql.gz"
  echo "Sichere die Datenbank nach $DATEI ..."
  docker compose --env-file leer.env exec -T -e PGPASSWORD="$DB_PASSWORT" db \
    pg_dump -U stig -d stig | gzip > "$DATEI"
  # Eine leere Sicherung ist keine. Lieber hier abbrechen.
  [ "$(gzip -dc "$DATEI" | head -c 100000 | wc -c)" -gt 1000 ] \
    || { echo "Sicherung ist leer -- Abbruch, nichts geändert."; exit 1; }
  echo "Sicherung: $(du -h "$DATEI" | cut -f1)"
  ENDE="COMMIT"
else
  # Im Probelauf wird auch der neue Mandant nur zur Probe angelegt.
  ENDE="ROLLBACK"
fi

psql_stig <<SQL
\\pset footer off
BEGIN;

-- Der Zielmandant: vorhanden lassen oder anlegen.
INSERT INTO mandant (name, kuerzel)
VALUES ('$(sicher "$ZIEL_NAME")', '$(sicher "$ZIEL_KUERZEL")')
ON CONFLICT (kuerzel) DO NOTHING;

-- Zugang für den, der den Bereich sehen soll -- nur für ihn.
INSERT INTO benutzer_zugang (benutzer_id, ziel_mandant_id, rolle)
SELECT b.id, m.id, 'verwalter'
  FROM benutzer b, mandant m
 WHERE lower(b.name) = lower('$(sicher "$ZUGANG_FUER")')
   AND b.rolle = 'verwalter' AND b.aktiv
   AND b.mandant_id = (SELECT mandant_id FROM objekt WHERE name = '$(sicher "$OBJEKT")')
   AND m.kuerzel = '$(sicher "$ZIEL_KUERZEL")'
ON CONFLICT DO NOTHING;

DO \$\$
BEGIN
  IF NOT EXISTS (
      SELECT 1 FROM benutzer_zugang z
        JOIN benutzer b ON b.id = z.benutzer_id
        JOIN mandant m ON m.id = z.ziel_mandant_id
       WHERE lower(b.name) = lower('$(sicher "$ZUGANG_FUER")')
         AND m.kuerzel = '$(sicher "$ZIEL_KUERZEL")') THEN
    RAISE EXCEPTION 'Kein aktiver Verwalter "%" im Bereich des Objekts -- niemand würde den neuen Bereich sehen. Abbruch.', '$(sicher "$ZUGANG_FUER")';
  END IF;
END \$\$;

SELECT tabelle AS "Tabelle", anzahl AS "Anzahl", hinweis AS "Hinweis"
  FROM objekt_umzug(
         (SELECT id FROM objekt WHERE name = '$(sicher "$OBJEKT")'),
         (SELECT id FROM mandant WHERE kuerzel = '$(sicher "$ZIEL_KUERZEL")'),
         $( [ "$MODUS" = "ausfuehren" ] && echo true || echo false ));

$ENDE;
SQL

if [ "$MODUS" = "ausfuehren" ]; then
  echo
  echo "=== Danach ==="
  psql_stig -tAc "
    SELECT m.name || ': ' || count(o.id) || ' Objekt(e)'
      FROM mandant m LEFT JOIN objekt o ON o.mandant_id = m.id
     GROUP BY m.name ORDER BY m.name"
fi
echo "UMZUG-VOLLSTAENDIG"
