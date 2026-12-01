import { NextResponse } from "next/server";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { one } from "@/lib/db";
import { benenneOrdnerUm, GRUNDORDNER, normalisiereOrdner } from "@/lib/akten";

export const dynamic = "force-dynamic";

/** Einen Ordner umbenennen: alles darin und darunter zieht mit. */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function PATCH(req: Request) {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || sitzung.rolle !== "verwalter") {
    return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  }
  const roh = (await req.json().catch(() => null)) as { bereich?: string; alt?: string; neu?: string } | null;
  const bereich = String(roh?.bereich ?? "allgemein");
  if (bereich !== "allgemein" && !(UUID.test(bereich) && (await one(`SELECT id FROM objekt WHERE id = $1`, [bereich])))) {
    return NextResponse.json({ fehler: "Unbekannter Bereich." }, { status: 404 });
  }
  const alt = normalisiereOrdner(roh?.alt);
  const neu = normalisiereOrdner(roh?.neu);
  if (!alt || !neu) return NextResponse.json({ fehler: "Alter und neuer Name gehören dazu." }, { status: 400 });
  // Die Grundordner tauchen ohnehin wieder auf -- sie umzubenennen, hieße
  // nur, ihren Inhalt woandershin zu tragen und einen leeren zu behalten.
  if ((GRUNDORDNER as readonly string[]).includes(alt)) {
    return NextResponse.json({ fehler: "Grundordner bleiben, wie sie heißen." }, { status: 400 });
  }
  const anzahl = await benenneOrdnerUm(bereich, alt, neu);
  return NextResponse.json({ ok: true, anzahl, ordner: neu });
}
