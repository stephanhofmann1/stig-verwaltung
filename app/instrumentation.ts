/**
 * Läuft einmal beim Start des Servers, bevor die erste Anfrage bedient wird.
 *
 * Einzige Aufgabe: die Systemeinstellungen aus der Datenbank über die
 * Umgebung legen (lib/einstellungen.ts). Danach liest jeder Code seine
 * Werte wie bisher aus process.env -- und bekommt den in der Verwaltung
 * gesetzten.
 *
 * Nur in Node, nicht im Edge-Teil (proxy.ts): Der braucht keine dieser
 * Werte und hat keine Datenbankverbindung.
 */
export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { ladeInsUmfeld } = await import("./lib/einstellungen");
  const r = await ladeInsUmfeld();
  if (r.fehler) {
    console.warn(`[einstellungen] Nicht aus der Datenbank gelesen, es gilt die .env: ${r.fehler}`);
  } else if (r.geladen > 0) {
    console.log(`[einstellungen] ${r.geladen} Werte aus der Verwaltung übernommen.`);
  }
}
