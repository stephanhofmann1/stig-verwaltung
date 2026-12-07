import { aktualisiereSendungen } from "@/lib/briefe";
import { fuerAlleMandanten, pruefeSchluessel } from "@/lib/aufgabenlauf";

/**
 * Lauf des Zeitplaners: holt zu verbindlich versendeten Briefen die
 * Sendungsnummer und den Zustellstatus bei LetterXpress. Versendet nichts.
 */
export async function POST(req: Request) {
  return (
    pruefeSchluessel(req) ??
    fuerAlleMandanten("briefstatus", () => aktualisiereSendungen(), (e) => [
      ...e.fehler,
      ...(e.unterbrochen > 0
        ? [`${e.unterbrochen} Brief(e) mit unterbrochener Übermittlung -- im LetterXpress-Konto prüfen.`]
        : []),
    ])
  );
}
