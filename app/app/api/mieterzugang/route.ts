import { NextResponse } from "next/server";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { EINLADUNG_TAGE, entsperre, ladeEin, sperre, zeigeZahlungen } from "@/lib/mieterzugang";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Zugang eines Mieters zum Mieterbereich verwalten. Nur für Verwalter.
 *
 * POST { mietverhaeltnis_id, aktion: "einladen" | "sperren" | "entsperren"
 *        | "zahlungen", zeigen? }
 *
 * "einladen" liefert den Code genau einmal -- gespeichert ist nur der Hash.
 * Verschickt wird hier nichts; das macht der Mensch davor.
 */
export async function POST(req: Request) {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || sitzung.rolle !== "verwalter") {
    return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  }
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const mv = String(b?.mietverhaeltnis_id ?? "");
  if (!UUID.test(mv)) {
    return NextResponse.json({ fehler: "mietverhaeltnis_id fehlt." }, { status: 400 });
  }
  const weg = () => NextResponse.json({ fehler: "Dieses Mietverhältnis läuft nicht mehr." }, { status: 404 });

  switch (b?.aktion) {
    case "einladen": {
      const e = await ladeEin(mv, sitzung.name);
      if (!e) return weg();
      const basis = `https://${process.env.DOMAIN ?? "stig-immobilien.de"}`;
      return NextResponse.json({ ok: true, link: `${basis}/e/${e.code}`, ablauf: e.ablauf, tage: EINLADUNG_TAGE });
    }
    case "sperren":
      return (await sperre(mv)) ? NextResponse.json({ ok: true }) : weg();
    case "entsperren":
      return (await entsperre(mv)) ? NextResponse.json({ ok: true }) : weg();
    case "zahlungen":
      if (typeof b.zeigen !== "boolean") break;
      return (await zeigeZahlungen(mv, b.zeigen)) ? NextResponse.json({ ok: true }) : weg();
  }
  return NextResponse.json({ fehler: "Unbekannte Aktion." }, { status: 400 });
}
