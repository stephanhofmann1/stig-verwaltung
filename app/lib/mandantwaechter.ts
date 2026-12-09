/**
 * Jedes offene Fenster arbeitet in dem Bereich, den es anzeigt.
 *
 * DER FEHLER, DEN DAS BEHEBT (09.12.2026)
 *
 * Der aktive Mandant steht im Sitzungscookie, und ein Cookie gilt für den
 * ganzen Browser. Wer in einem Fenster den Bereich wechselt, wechselt ihn
 * damit für alle offenen Fenster -- auch für die, die davon nichts wissen.
 * Die zeigen oben weiter den alten Bereich an, aber ihre nächste Anfrage
 * läuft im neuen.
 *
 * So ist es am 09.12.2026 bei einem Mietverhältnis im privaten Bereich
 * mehrfach passiert: Die Seite zeigte "Stephan Hofmann (privat)", das
 * Cookie stand inzwischen wieder auf der eGbR. Ein Upload scheiterte mit
 * "mietverhaeltnis: nicht gefunden", ein Mietstand mit "Mietverhältnis
 * nicht gefunden", ein Neuladen zeigte "Nichts gefunden". Gefährlicher
 * ist der Fall ohne Fehlermeldung: Was keinen Bezug prüft -- ein neuer
 * Vorgang, ein Beleg --, wäre still im falschen Bereich gelandet. Genau
 * davor warnt MandantWahl.tsx: ein privater Beleg in der Buchhaltung der
 * eGbR.
 *
 * WIE ES JETZT LÄUFT
 *
 * 1. Jede Seite kennt den Bereich, in dem sie gebaut wurde. Der Wächter
 *    (components/MandantWaechter.tsx) gibt ihn jeder eigenen Anfrage als
 *    Kopfzeile mit.
 * 2. proxy.ts vergleicht ihn mit dem Cookie. Weichen beide ab, wird die
 *    Anfrage NICHT ausgeführt, sondern mit 409 und einer Marke
 *    beantwortet. Damit landet nie etwas im falschen Bereich.
 * 3. Der Wächter sieht die Marke, stellt den Bereich des Fensters wieder
 *    her -- über denselben Weg wie der Umschalter, also mit allen
 *    Prüfungen in /api/mandant/wechseln -- und schickt die Anfrage ein
 *    zweites Mal.
 *
 * Für den Benutzer heißt das: Was er sieht, ist der Bereich, in dem er
 * handelt. Arbeitet er danach im anderen Fenster weiter, holt sich das
 * seinen Bereich auf dieselbe Weise zurück.
 *
 * Diese Datei ist rein: keine Datenbank, kein next/headers. proxy.ts und
 * die Komponente im Browser binden sie beide ein.
 */

/** Der Mandant, in dem die anfragende Seite gebaut wurde. */
export const KOPF_MANDANT = "x-stig-mandant";

/** Ob die anfragende Seite in der Gesamtsicht gebaut wurde: "1" oder "0". */
export const KOPF_GESAMT = "x-stig-gesamt";

/**
 * Marke an der 409-Antwort. Der Wächter reagiert nur auf sie -- ein 409
 * aus einer Route ("Kürzel vergeben", "nur lesen") ist etwas anderes und
 * geht unverändert an die Seite.
 */
export const KOPF_GEWECHSELT = "x-stig-mandant-gewechselt";

/** Der Satz, wenn sich der Bereich nicht von selbst wiederherstellen lässt. */
export const MANDANT_GEWECHSELT =
  "Der Bereich wurde in einem anderen Fenster gewechselt. Bitte die Seite neu laden.";

/**
 * Wege, die den Bereich selbst setzen oder die Sitzung erst begründen.
 * Sie werden nie verglichen: Wer den Bereich wechselt, will ja gerade
 * einen anderen als den angezeigten.
 */
const OHNE_VERGLEICH = [
  "/api/mandant/wechseln",
  "/api/mandant/gesamtsicht",
  "/api/anmelden",
];

export function ohneVergleich(pfad: string): boolean {
  // /api/mandant selbst legt einen Mandanten an und wechselt hinein.
  if (pfad === "/api/mandant") return true;
  return OHNE_VERGLEICH.some((p) => pfad === p || pfad.startsWith(p + "/"));
}

/** Passt der Bereich des Fensters zum Bereich im Cookie? */
export function weichtAb(a: {
  fenster: string;
  fensterGesamt: boolean;
  cookie: string;
  cookieGesamt: boolean;
}): boolean {
  return a.fenster !== a.cookie || a.fensterGesamt !== a.cookieGesamt;
}

/**
 * Bekommt diese Anfrage die Angabe des Fensters mit?
 *
 * Nur eigene Adressen -- eine fremde Seite erfährt nichts über Mandanten.
 * Statische Dateien laufen nicht durch den Proxy und brauchen nichts.
 */
export function kopfNoetig(url: URL, herkunft: string): boolean {
  if (url.origin !== herkunft) return false;
  if (url.pathname.startsWith("/_next/static/")) return false;
  if (url.pathname.startsWith("/_next/image")) return false;
  return !ohneVergleich(url.pathname);
}

/**
 * Lädt der Router hier nur vorab (Verweis im Bild), statt eine Seite
 * aufzurufen? Next kennzeichnet das mit eigenen Kopfzeilen. Warum das
 * Vorausladen ohne Wächter bleibt, steht in components/MandantWaechter.tsx.
 */
export function vorausladen(kopf: Headers): boolean {
  return (
    kopf.get("next-router-prefetch") !== null ||
    kopf.get("next-router-segment-prefetch") !== null
  );
}

/**
 * Lässt sich eine Anfrage mit diesem Körper ein zweites Mal schicken?
 *
 * Ein Datenstrom ist nach dem ersten Senden verbraucht. Eine solche
 * Anfrage geht ohne Kopfzeile hinaus und verhält sich wie bisher -- lieber
 * ohne Wächter als mit einem zweiten Versuch, der leer ankommt.
 */
export function wiederholbar(koerper: unknown): boolean {
  if (koerper === null || koerper === undefined) return true;
  if (typeof koerper === "string") return true;
  if (typeof FormData !== "undefined" && koerper instanceof FormData) return true;
  if (typeof URLSearchParams !== "undefined" && koerper instanceof URLSearchParams) {
    return true;
  }
  if (typeof Blob !== "undefined" && koerper instanceof Blob) return true;
  if (koerper instanceof ArrayBuffer || ArrayBuffer.isView(koerper)) return true;
  return false;
}
