import { NextResponse } from "next/server";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { entscheide } from "@/lib/posteingang";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Ja oder Nein zu einem Vorschlag aus dem Posteingang. Bei Ja dürfen die
 * Angaben geändert mitkommen; dann gilt das Geänderte, und der Vorschlag
 * zählt nicht in die Serie, mit der sich eine Art die Selbstständigkeit
 * verdient (lib/posteingang.ts: vertrauensLage).
 */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || sitzung.rolle !== "verwalter") {
    return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  }
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ fehler: "nicht gefunden" }, { status: 404 });
  const roh = (await req.json().catch(() => null)) as { ja?: unknown; parameter?: unknown } | null;
  if (typeof roh?.ja !== "boolean") return NextResponse.json({ fehler: "Ja oder Nein fehlt." }, { status: 400 });

  const parameter =
    roh.parameter && typeof roh.parameter === "object" && !Array.isArray(roh.parameter)
      ? (roh.parameter as Record<string, unknown>)
      : undefined;
  const r = await entscheide(id, { ja: roh.ja, parameter, wer: sitzung.name });
  return NextResponse.json(r, { status: r.ok ? 200 : 409 });
}
