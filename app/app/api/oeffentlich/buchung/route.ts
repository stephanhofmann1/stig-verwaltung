import { NextResponse } from "next/server";
import { mitMandant } from "@/lib/mandant";
import { buchung, Buchungsfehler, findeBuchung, speichereDaten, unterschreibe, widerrufe } from "@/lib/zimmerbuchung";
import { pruefeGeburtsdatum, pruefeName, pruefeTelefon, pruefeText } from "@/lib/buchungsregeln";

export const dynamic = "force-dynamic";

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/**
 * Was jemand mit seinem persönlichen Buchungslink tun kann: Angaben
 * speichern, unterschreiben, widerrufen. Nur per POST und nur mit dem Code
 * aus der E-Mail. Antworten sind Kennwörter (lib/buchungstexte.ts, f_…).
 */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const z = await findeBuchung(String(b?.code ?? ""));
  if (!b || !z) return NextResponse.json({ grund: "abgelaufen" }, { status: 404 });
  const s = (k: string) => (typeof b[k] === "string" ? (b[k] as string).trim() : "");

  try {
    return await mitMandant(z.mandant, async () => {
      if (b.aktion === "daten") {
        const v = await buchung(z.id);
        const w = {
          voller_name: pruefeName(s("name")),
          geburtsdatum: pruefeGeburtsdatum(s("geburtsdatum"), v!.beginn),
          geburtsort: pruefeText(s("geburtsort"), 2, 80),
          strasse: pruefeText(s("strasse"), 3, 100),
          ort: pruefeText(s("ort"), 3, 100),
          telefon: pruefeTelefon(s("telefon")),
        };
        const namen = { voller_name: "name" } as Record<string, string>;
        const felder = Object.entries(w).filter(([, x]) => !x).map(([k]) => namen[k] ?? k);
        if (felder.length) return NextResponse.json({ grund: "daten", felder }, { status: 400 });
        await speichereDaten(z.id, {
          voller_name: w.voller_name!, geburtsdatum: w.geburtsdatum!, geburtsort: w.geburtsort!,
          anschrift: `${w.strasse}, ${w.ort}`, telefon: w.telefon!,
        });
        return NextResponse.json({ ok: true });
      }
      if (b.aktion === "unterschreiben") {
        const png = Buffer.from(s("unterschrift").replace(/^data:image\/png;base64,/, ""), "base64");
        if (png.length < 200 || png.length > 400_000 || !png.subarray(0, 8).equals(PNG)) {
          return NextResponse.json({ grund: "unterschrift" }, { status: 400 });
        }
        if (b.gelesen !== true) return NextResponse.json({ grund: "haken" }, { status: 400 });
        await unterschreibe(z.id, { stand: s("stand"), png, frueher: b.frueher === true });
        return NextResponse.json({ ok: true });
      }
      if (b.aktion === "widerrufen") {
        await widerrufe(z.id);
        return NextResponse.json({ ok: true });
      }
      return NextResponse.json({ grund: "nicht" }, { status: 400 });
    });
  } catch (e) {
    if (e instanceof Buchungsfehler) return NextResponse.json({ grund: e.grund }, { status: 409 });
    console.error("[buchung]", e);
    return NextResponse.json({ grund: "nicht" }, { status: 500 });
  }
}
