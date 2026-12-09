import { one } from "./db";
import { mitMandant } from "./mandant";
import { angemeldeteSitzung } from "./anmeldung";
import { zugaengeFuer } from "./zugang";

/**
 * Liegt ein Eintrag, den es im aktiven Bereich nicht gibt, in einem
 * anderen Bereich dieses Kontos?
 *
 * WOFÜR (09.12.2026)
 *
 * Ein Verweis auf ein Mietverhältnis zeigte "Nichts gefunden", obwohl es
 * das Mietverhältnis gab -- im Bereich "privat", während das Cookie auf
 * der eGbR stand, weil in einem anderen Fenster gewechselt worden war.
 * "Nichts gefunden" war dort keine Auskunft, sondern eine falsche.
 *
 * Jetzt fragt die Seite, bevor sie aufgibt, die übrigen Bereiche dieses
 * Kontos ab und bietet den Wechsel an. Gewechselt wird nicht von selbst:
 * Ein Wechsel gilt für alle offenen Fenster, und das soll man sehen, bevor
 * es passiert.
 *
 * WAS DABEI NICHT PASSIEREN DARF
 *
 * Dass ein fremder Bereich verraten wird. Gefragt werden nur die Bereiche
 * aus zugaenge_fuer() -- also die, in die dieses Konto ohnehin wechseln
 * darf --, und jeder unter seinem eigenen Mandanten (mitMandant), mit der
 * Zeilensicherheit dazwischen wie bei jeder anderen Abfrage.
 *
 * Die vier Abfragen stehen ausgeschrieben da und nicht als eine mit
 * eingesetztem Tabellennamen: So kommt der Name nie aus der Anfrage, und
 * pruefe-sql.mts kann jede einzelne gegen die Datenbank halten --
 * zusammengesetzte Texte überspringt es.
 */

const ABFRAGE = {
  mietverhaeltnis: `SELECT 1 AS da FROM mietverhaeltnis WHERE id = $1`,
  einheit: `SELECT 1 AS da FROM einheit WHERE id = $1`,
  objekt: `SELECT 1 AS da FROM objekt WHERE id = $1`,
  vorgang: `SELECT 1 AS da FROM vorgang WHERE id = $1`,
} as const;

export type Eintragsart = keyof typeof ABFRAGE;

export interface Anderswo {
  /** Der Bereich, in dem der Eintrag liegt. */
  mandant: string;
  name: string;
  /** Der Bereich, der gerade gewählt ist -- für den Satz auf der Seite. */
  aktuell: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function anderswoGefunden(
  art: Eintragsart,
  id: string,
): Promise<Anderswo | null> {
  if (!UUID.test(id)) return null;
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || sitzung.rolle === "mieter") return null;

  const zugaenge = await zugaengeFuer(sitzung).catch(() => []);
  if (zugaenge.length < 2) return null;
  const aktuell = zugaenge.find((z) => z.mandant === sitzung.mandant)?.name ?? null;

  for (const z of zugaenge) {
    if (z.mandant === sitzung.mandant) continue;
    const treffer = await mitMandant(z.mandant, () =>
      one<{ da: number }>(ABFRAGE[art], [id]),
    ).catch(() => null);
    if (treffer) return { mandant: z.mandant, name: z.name, aktuell };
  }
  return null;
}
