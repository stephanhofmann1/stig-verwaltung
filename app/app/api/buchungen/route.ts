import { NextResponse } from "next/server";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { pruefeEmail } from "@/lib/mieterzugang";
import { pruefeTelefon, pruefeText } from "@/lib/buchungsregeln";
import {
  ausweisGesehen, bestaetigeZahlung, biete, Buchungsfehler, loescheWartend, meldeZimmer, schickeNochmal, storniere,
} from "@/lib/zimmerbuchung";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const nein = (fehler: string, status = 400) => NextResponse.json({ fehler }, { status });

/** Buchungen und Warteliste verwalten. Nur für Verwalter. */
export async function POST(req: Request) {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || sitzung.rolle !== "verwalter") return nein("nicht berechtigt", 403);
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!b) return nein("Keine Daten.");
  const s = (k: string) => String(b[k] ?? "").trim();
  const zahl = (k: string) => Math.round(Number(s(k).replace(",", ".")) * 100) / 100;
  const id = s("id");

  try {
    switch (b.aktion) {
      case "anbieten": {
        const name = pruefeText(s("name"), 2, 120);
        const email = pruefeEmail(s("email"));
        const telefon = s("telefon") ? pruefeTelefon(s("telefon")) : null;
        if (!UUID.test(s("einheit_id"))) return nein("Bitte ein Zimmer wählen.");
        if (!name) return nein("Bitte den Namen angeben.");
        if (!email) return nein("Bitte die E-Mail-Adresse prüfen.");
        if (s("telefon") && !telefon) return nein("Bitte die Telefonnummer prüfen.");
        if (!/^\d{4}-\d{2}-\d{2}$/.test(s("beginn"))) return nein("Bitte den Einzugstag angeben.");
        const kaltmiete = zahl("kaltmiete"), nebenkosten = zahl("nebenkosten"), kaution = zahl("kaution");
        if (!(kaltmiete > 0) || !(nebenkosten >= 0)) return nein("Bitte Kaltmiete und Nebenkosten angeben.");
        if (!(kaution >= 0)) return nein("Bitte die Kaution angeben.");
        if (kaution > 3 * kaltmiete) return nein("Mehr als drei Kaltmieten Kaution sind nicht erlaubt (§ 551 BGB).");
        const verzicht = Number(b.verzicht_monate);
        if (!Number.isInteger(verzicht) || verzicht < 0 || verzicht > 12) return nein("Mindestlaufzeit: 0 bis 12 Monate.");
        if (typeof b.besichtigt !== "boolean") return nein("Bitte angeben, ob das Zimmer vor Ort besichtigt wurde.");
        const stunden = [24, 48, 72, 168].includes(Number(b.stunden)) ? Number(b.stunden) : 48;
        return NextResponse.json({
          ok: true,
          ...(await biete({
            einheit_id: s("einheit_id"), name, email, telefon, sprache: s("sprache") === "en" ? "en" : "de",
            beginn: s("beginn"), kaltmiete, nebenkosten, kaution, verzicht_monate: verzicht,
            besichtigt: b.besichtigt, stunden, wer: sitzung.name,
          })),
        });
      }
      case "melden": {
        const ids = Array.isArray(b.ids) ? b.ids.map(String).filter((x) => UUID.test(x)) : [];
        if (!UUID.test(s("einheit_id")) || !ids.length) return nein("Niemand ausgewählt.");
        const ab = /^\d{4}-\d{2}-\d{2}$/.test(s("ab")) ? s("ab") : null;
        return NextResponse.json({ ok: true, n: await meldeZimmer(s("einheit_id"), ids, ab, zahl("miete") || null) });
      }
    }
    if (!UUID.test(id)) return nein("Unbekannte Aktion.");
    switch (b.aktion) {
      case "nochmal": return NextResponse.json({ ok: true, gesendet: await schickeNochmal(id) });
      case "bezahlt": await bestaetigeZahlung(id, sitzung.name); break;
      case "ausweis": await ausweisGesehen(id, b.ja === true); break;
      case "aufheben": await storniere(id, sitzung.name); break;
      case "warteliste_loeschen": await loescheWartend(id); break;
      default: return nein("Unbekannte Aktion.");
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    if (e instanceof Buchungsfehler) return nein(e.message, 409);
    console.error("[buchungen]", e);
    return nein("Das hat nicht geklappt. Bitte noch einmal versuchen.", 500);
  }
}
