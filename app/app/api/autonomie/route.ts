import { NextResponse } from "next/server";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { istHandlungsart, ladeAutonomie, setzeNotaus, setzeStufe } from "@/lib/posteingang";

export const dynamic = "force-dynamic";

/**
 * Wie selbstständig der Posteingang arbeitet: je Art "fragen" oder
 * "selbst", und der Notaus für alles. Nur ein Mensch schaltet um.
 */
export async function GET() {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || sitzung.rolle === "mieter") {
    return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  }
  return NextResponse.json(await ladeAutonomie());
}

export async function POST(req: Request) {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || sitzung.rolle !== "verwalter") {
    return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  }
  const roh = (await req.json().catch(() => null)) as { art?: unknown; stufe?: unknown; notaus?: unknown } | null;
  if (typeof roh?.notaus === "boolean") {
    await setzeNotaus(roh.notaus);
    return NextResponse.json({ ok: true, ...(await ladeAutonomie()) });
  }
  if (istHandlungsart(roh?.art) && (roh?.stufe === "fragen" || roh?.stufe === "selbst")) {
    await setzeStufe(roh.art, roh.stufe, sitzung.name);
    return NextResponse.json({ ok: true, ...(await ladeAutonomie()) });
  }
  return NextResponse.json({ fehler: "Unvollständige Angaben." }, { status: 400 });
}
