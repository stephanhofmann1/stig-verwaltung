import { NextResponse } from "next/server";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { darfSchreiben } from "@/lib/dokumente";
import { briefMitDatei, probelauf, versende, verwirf } from "@/lib/briefe";

export const dynamic = "force-dynamic";

/**
 * Ein Brief: ansehen (GET liefert das PDF), proben, versenden, verwerfen.
 *
 * "versenden" ist die einzige Stelle der Anwendung, an der Geld für Post
 * ausgegeben wird. Ob es darf, entscheidet lib/briefe.ts (darfVersenden)
 * neu aus der Datenbank -- der Browser schickt nur, welcher Brief und was.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || sitzung.rolle === "mieter") {
    return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  }
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ fehler: "keine Kennung" }, { status: 400 });

  const g = await briefMitDatei(id);
  if (!g) return NextResponse.json({ fehler: "nicht gefunden" }, { status: 404 });

  const name = g.brief.dateiname.replace(/[^\w.\- ]+/g, "_");
  return new NextResponse(new Uint8Array(g.inhalt), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(g.inhalt.length),
      "Content-Disposition": `inline; filename="${name}"`,
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || !darfSchreiben(sitzung.rolle)) {
    return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  }
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ fehler: "keine Kennung" }, { status: 400 });

  const body = (await req.json().catch(() => ({}))) as { aktion?: string };
  try {
    switch (body.aktion) {
      case "probelauf": {
        const s = await probelauf(id, sitzung.name);
        return NextResponse.json({ ok: true, kosten: s.kosten, anschrift: s.erkannteAnschrift });
      }
      case "versenden": {
        const r = await versende(id, sitzung.name);
        return NextResponse.json({ ok: true, status: r.status, kosten: r.stand.kosten });
      }
      case "verwerfen": {
        const ok = await verwirf(id, sitzung.name);
        return ok
          ? NextResponse.json({ ok: true })
          : NextResponse.json({ fehler: "Nur ein Entwurf lässt sich verwerfen." }, { status: 409 });
      }
      default:
        return NextResponse.json({ fehler: `Unbekannte Aktion "${body.aktion ?? ""}".` }, { status: 400 });
    }
  } catch (e) {
    return NextResponse.json({ fehler: (e as Error).message }, { status: 409 });
  }
}
