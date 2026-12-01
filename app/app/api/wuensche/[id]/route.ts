import { NextResponse } from "next/server";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { istBetreiber } from "@/lib/einstellungen";
import { aktualisiere, bessereNach, ladeWuensche, uebernimm, verwirfWunsch } from "@/lib/wuensche";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Stand holen, übernehmen, nachbessern, verwerfen. */
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || sitzung.rolle !== "verwalter" || !(await istBetreiber())) {
    return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  }
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ fehler: "nicht gefunden" }, { status: 404 });
  const roh = (await req.json().catch(() => null)) as { aktion?: string; text?: string } | null;

  let r: { ok: boolean; fehler?: string; hinweis?: string };
  try {
    switch (roh?.aktion) {
      case "aktualisieren":
        r = await aktualisiere(id);
        break;
      case "uebernehmen":
        r = await uebernimm(id, sitzung.name);
        break;
      case "nachbessern":
        r = await bessereNach(id, String(roh.text ?? ""), sitzung.name);
        break;
      case "verwerfen":
        r = await verwirfWunsch(id, sitzung.name);
        break;
      default:
        return NextResponse.json({ fehler: "Unbekannte Aktion." }, { status: 400 });
    }
  } catch (e) {
    r = { ok: false, fehler: (e as Error).message };
  }
  return NextResponse.json({ ...r, wuensche: await ladeWuensche() }, { status: r.ok ? 200 : 422 });
}
