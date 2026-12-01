/**
 * Zwei Konstanten der Gesamtsicht (db/042), ohne Datenbankanbindung.
 *
 * Eigene Datei, weil proxy.ts sie braucht und lib/db.ts den Pool
 * mitbringt -- der hat im Proxy nichts zu suchen.
 */

/** Der Keks: "ich möchte alle meine Bereiche lesen". */
export const KEKS_GESAMT = "stig_gesamt";

/** Der Satz, wenn in der Gesamtsicht geschrieben werden soll. */
export const NUR_LESEN =
  "In der Gesamtsicht wird nur gelesen. Zum Ändern links oben einen Bereich wählen.";
