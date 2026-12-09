import { NextResponse } from "next/server";
import { mitMandant, mandantFuerAdresse, alleMandanten } from "@/lib/mandant";
import {
  handschlag,
  holeMedium,
  konfig,
  leseNutzlast,
  setzeZustellung,
  signaturGueltig,
  verarbeiteWhatsapp,
} from "@/lib/whatsapp";
import { planeWhatsappEntwurf } from "@/lib/whatsapp-agent";

export const dynamic = "force-dynamic";

/**
 * Der Eingang von WhatsApp (lib/whatsapp.ts, 09.12.2026).
 *
 * Ohne Sitzung erreichbar (proxy.ts, OFFEN). Die Tür ist trotzdem zu:
 *   GET   nur mit dem Prüfwort (WHATSAPP_PRUEFWORT), das bei Meta als
 *         "Verify token" eingetragen ist
 *   POST  nur mit gültiger Signatur von Meta (X-Hub-Signature-256 über den
 *         Rohtext, Schlüssel WHATSAPP_APP_GEHEIMNIS). Geprüft wird, BEVOR
 *         irgendetwas gelesen oder gespeichert wird.
 *
 * Welcher Mandant? Derselbe, an den die Verwaltungsadresse geht
 * (WHATSAPP_ADRESSE, sonst ABSENDER_EMAIL) -- so landet WhatsApp dort, wo
 * auch die Mails landen. Gibt es nur einen Mandanten, ist es dieser.
 *
 * Nach dem Eingang schreibt der Agent sofort einen Entwurf
 * (lib/whatsapp-agent.ts) -- zur Freigabe, nicht zum Versand.
 *
 * Antwortet die Route nicht mit 200, stellt Meta später erneut zu. Darum
 * 503, wenn der Mandant fehlt: Eine verlorene Mieternachricht wäre
 * schlimmer als eine spätere.
 */
export async function GET(req: Request) {
  const challenge = handschlag(new URL(req.url).searchParams, process.env.WHATSAPP_PRUEFWORT);
  if (challenge === null) return new Response("Forbidden", { status: 403 });
  return new Response(challenge, { status: 200, headers: { "content-type": "text/plain" } });
}

async function whatsappMandant(): Promise<string | null> {
  const adresse =
    process.env.WHATSAPP_ADRESSE || process.env.ABSENDER_EMAIL || "verwaltung@stig-immobilien.de";
  const m = await mandantFuerAdresse(adresse);
  if (m) return m;
  const alle = await alleMandanten();
  return alle.length === 1 ? alle[0] : null;
}

export async function POST(req: Request) {
  const roh = await req.text();
  if (!signaturGueltig(roh, req.headers.get("x-hub-signature-256"), process.env.WHATSAPP_APP_GEHEIMNIS)) {
    return NextResponse.json({ fehler: "Signatur ungültig" }, { status: 401 });
  }

  let daten: unknown;
  try {
    daten = JSON.parse(roh);
  } catch {
    return NextResponse.json({ fehler: "Kein JSON" }, { status: 400 });
  }

  const { eingaenge, meldungen } = leseNutzlast(daten);
  if (eingaenge.length === 0 && meldungen.length === 0) return NextResponse.json({ ok: true });

  const mandant = await whatsappMandant();
  if (!mandant) {
    console.error("[whatsapp] Kein Mandant für die Verwaltungsadresse – Meta stellt später erneut zu.");
    return NextResponse.json({ fehler: "Kein Mandant" }, { status: 503 });
  }

  const k = konfig();
  let verarbeitet = 0;
  const vorgaenge = new Set<string>();
  for (const e of eingaenge) {
    const r = await mitMandant(mandant, () => verarbeiteWhatsapp(e));
    verarbeitet++;
    vorgaenge.add(r.vorgang_id);
    if (e.medium && k && !r.doppelt) {
      // Ein Foto, das sich nicht laden lässt, hält die Nachricht nicht auf:
      // Im Text steht "[Foto]", und das Original liegt weiter bei WhatsApp.
      await mitMandant(mandant, () => holeMedium(r.nachricht_id, e.medium!, k)).catch((f) =>
        console.error(`[whatsapp] Medium nicht übernommen: ${(f as Error).message}`),
      );
    }
  }
  // Der Agent schreibt seinen Entwurf gleich, nicht erst beim nächsten
  // Lauf des Zeitplaners -- nach einer kurzen Wartezeit, falls das
  // Gegenüber weiterschreibt (lib/whatsapp-agent.ts). Gesendet wird
  // dabei nichts.
  for (const v of vorgaenge) planeWhatsappEntwurf(mandant, v);

  for (const s of meldungen) {
    await mitMandant(mandant, () => setzeZustellung(s)).catch((f) =>
      console.error(`[whatsapp] Meldung nicht eingetragen: ${(f as Error).message}`),
    );
  }
  return NextResponse.json({ ok: true, verarbeitet, meldungen: meldungen.length });
}
