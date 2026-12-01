import { NextResponse } from "next/server";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { one } from "@/lib/db";
import { aendereAkte, aktenDokument } from "@/lib/akten";

export const dynamic = "force-dynamic";

/**
 * Ein Dokument der Akten verschieben, umbenennen, einordnen.
 * Löschen geht über /api/dokumente/<id> (DELETE) -- dort ist geregelt,
 * dass die Datei erst weg ist, wenn keine Zeile mehr auf sie zeigt.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || sitzung.rolle !== "verwalter") {
    return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  }
  const { id } = await params;
  if (!UUID.test(id) || !(await aktenDokument(id))) {
    return NextResponse.json({ fehler: "nicht gefunden" }, { status: 404 });
  }

  const roh = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  if (!roh) return NextResponse.json({ fehler: "Keine Angaben." }, { status: 400 });

  const aenderung: Parameters<typeof aendereAkte>[1] = {};
  if ("bereich" in roh) {
    const b = String(roh.bereich ?? "");
    if (b === "allgemein") aenderung.objekt_id = null;
    else if (UUID.test(b) && (await one(`SELECT id FROM objekt WHERE id = $1`, [b]))) aenderung.objekt_id = b;
    else return NextResponse.json({ fehler: "Unbekannter Bereich." }, { status: 404 });
  }
  if (typeof roh.ordner === "string") aenderung.ordner = roh.ordner;
  if (typeof roh.bezeichnung === "string") aenderung.bezeichnung = roh.bezeichnung.slice(0, 200);
  if (typeof roh.art === "string") aenderung.art = roh.art;

  const ok = await aendereAkte(id, aenderung);
  return NextResponse.json({ ok, dokument: await aktenDokument(id) });
}
