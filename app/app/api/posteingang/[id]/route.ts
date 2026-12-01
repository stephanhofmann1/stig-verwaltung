import { NextResponse } from "next/server";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { verwirf, werteAus } from "@/lib/posteingang";

export const dynamic = "force-dynamic";
export const maxDuration = 120;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Neu auswerten oder verwerfen. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || sitzung.rolle !== "verwalter") {
    return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  }
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ fehler: "nicht gefunden" }, { status: 404 });
  const roh = (await req.json().catch(() => null)) as { aktion?: string } | null;

  if (roh?.aktion === "auswerten") {
    const r = await werteAus(id, { wer: sitzung.name });
    return NextResponse.json(r, { status: r.ok ? 200 : 422 });
  }
  if (roh?.aktion === "verwerfen") {
    const ok = await verwirf(id, sitzung.name);
    return NextResponse.json({ ok }, { status: ok ? 200 : 409 });
  }
  return NextResponse.json({ fehler: "Unbekannte Aktion." }, { status: 400 });
}
