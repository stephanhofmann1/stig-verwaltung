import { fuerAlleMandanten, pruefeSchluessel } from "@/lib/aufgabenlauf";
import { laufBuchungen } from "@/lib/zimmerbuchung";

/**
 * Online-Buchungen weiterführen: Zahlungen erkennen, erinnern, am Einzugstag
 * begrüßen, Abgelaufenes schließen. Läuft direkt nach dem Kontoabruf.
 */
export async function POST(req: Request) {
  return pruefeSchluessel(req) ?? fuerAlleMandanten("buchungen", () => laufBuchungen(), (w) => w.hinweise);
}
