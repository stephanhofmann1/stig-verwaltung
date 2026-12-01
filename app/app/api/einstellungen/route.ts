import { NextResponse } from "next/server";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { istBetreiber, speichereEinstellung, stand } from "@/lib/einstellungen";

export const dynamic = "force-dynamic";

/**
 * Systemeinstellungen lesen und ändern (lib/einstellungen.ts).
 *
 * Nur der Betreiber, und nur mit Schreibrecht. Geheime Werte gehen nie
 * zurück an den Browser -- auch nicht teilweise.
 */
async function darf(): Promise<{ name: string } | null> {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || sitzung.rolle !== "verwalter") return null;
  return (await istBetreiber()) ? { name: sitzung.name } : null;
}

export async function GET() {
  if (!(await darf())) return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  return NextResponse.json(await stand());
}

export async function POST(req: Request) {
  const wer = await darf();
  if (!wer) return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  const roh = (await req.json().catch(() => null)) as { schluessel?: unknown; wert?: unknown } | null;
  if (typeof roh?.schluessel !== "string") {
    return NextResponse.json({ fehler: "Welche Einstellung?" }, { status: 400 });
  }
  const wert = roh.wert === null ? null : typeof roh.wert === "string" ? roh.wert : undefined;
  if (wert === undefined) return NextResponse.json({ fehler: "Kein Wert." }, { status: 400 });
  const r = await speichereEinstellung(roh.schluessel, wert, wer.name);
  if (!r.ok) return NextResponse.json(r, { status: 422 });
  return NextResponse.json({ ok: true, ...(await stand()) });
}
