/**
 * Arten von Eingängen, die keine Miete sind (buchung.einnahme_art,
 * Migration 045). Ohne Server-Importe, damit auch die Prüfliste im
 * Browser sie benutzen kann.
 */
export const EINNAHME_ARTEN = {
  kaution: "Kaution",
  darlehen: "Darlehen",
  einlage: "Einlage eines Gesellschafters",
  umbuchung: "Umbuchung zwischen eigenen Konten",
  erstattung: "Rückerstattung",
  miete_ohne_soll: "Miete ohne Sollstellung im Portal",
  guthaben: "Guthaben des Mieters (freiwillige Mehrzahlung)",
  sonstiges: "Sonstiger Eingang",
} as const;

export type EinnahmeArt = keyof typeof EINNAHME_ARTEN;

export function istEinnahmeArt(x: unknown): x is EinnahmeArt {
  return typeof x === "string" && Object.prototype.hasOwnProperty.call(EINNAHME_ARTEN, x);
}

/**
 * Braucht ein so eingeordneter Eingang einen Beleg?
 *
 * Kaution, Darlehen, Einlage, Umbuchung und Mieteingang sind durch Vertrag
 * bzw. Kontoauszug belegt. Eine Rückerstattung gehört zu ihrer
 * ursprünglichen Rechnung (Gutschrift), und "Sonstiges" ist gerade der
 * Fall, den jemand noch ansehen soll -- beide bleiben belegpflichtig.
 */
export function belegfrei(art: EinnahmeArt): boolean {
  return art !== "erstattung" && art !== "sonstiges";
}
