import { normalisiereOrdner } from "./akten";
import { istArt } from "./dokumente";
import { datumOderNull, textOderNull } from "./sortierplan";

/**
 * Was der Server mit einer Datei aus dem Sortierplan-Import annimmt
 * (lib/sortierplan.ts, /api/akten). Der Browser schickt die Angaben mit;
 * geprüft wird hier noch einmal, denn sie kommen aus der Anfrage.
 */

export interface Angabe {
  ordner: string;
  bezeichnung: string | null;
  art: string | null;
  datum: string | null;
}

/** Die Angaben, die mit einer Datei an /api/akten gehen -- geprüft. */
export function leseAngabe(roh: unknown): Angabe | null {
  if (typeof roh !== "string" || !roh.trim()) return null;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(roh);
  } catch {
    return null;
  }
  if (!o || typeof o !== "object") return null;
  const art = textOderNull(o.art, 40);
  return {
    ordner: normalisiereOrdner(String(o.ordner ?? "")),
    bezeichnung: textOderNull(o.bezeichnung, 200),
    art: art && istArt(art) ? art : null,
    datum: datumOderNull(o.datum),
  };
}
