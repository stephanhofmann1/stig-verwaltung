import { NextResponse } from "next/server";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { istBetreiber } from "@/lib/einstellungen";
import { ladeWuensche, reicheEin } from "@/lib/wuensche";

export const dynamic = "force-dynamic";

/**
 * Wünsche an die Weiterentwicklung (lib/wuensche.ts). Nur der Betreiber:
 * Ein Wunsch ändert die Anwendung für alle Mandanten.
 */
async function darf() {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || sitzung.rolle !== "verwalter") return null;
  return (await istBetreiber()) ? sitzung : null;
}

export async function GET() {
  if (!(await darf())) return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  return NextResponse.json({ wuensche: await ladeWuensche() });
}

export async function POST(req: Request) {
  const sitzung = await darf();
  if (!sitzung) return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  const roh = (await req.json().catch(() => null)) as { titel?: unknown; beschreibung?: unknown } | null;
  const r = await reicheEin({
    titel: String(roh?.titel ?? ""),
    beschreibung: String(roh?.beschreibung ?? ""),
    von: sitzung.name,
  });
  return NextResponse.json({ ...r, wuensche: await ladeWuensche() }, { status: r.ok ? 200 : 422 });
}
