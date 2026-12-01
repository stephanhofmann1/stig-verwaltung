import { NextResponse } from "next/server";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { AKTEN_GRENZE_BYTES } from "@/lib/akten";
import { legeBriefAn, werteAus } from "@/lib/posteingang";

export const dynamic = "force-dynamic";
// Die Auswertung eines Scans dauert, je nach Seitenzahl, 10 bis 60 Sekunden.
export const maxDuration = 120;

/**
 * Einen Brief einliefern: eine Datei, oder mehrere Fotos, die zu einem
 * PDF werden. Danach wird sofort ausgewertet -- wer hochlädt, will die
 * Vorschläge sehen. Scheitert die Auswertung, ist der Brief trotzdem da
 * (in den Akten und im Posteingang) und lässt sich neu auswerten.
 */
export async function POST(req: Request) {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || sitzung.rolle !== "verwalter") {
    return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  }
  if (!(req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    return NextResponse.json({ fehler: "Erwartet wird ein Formular mit Datei." }, { status: 415 });
  }
  const form = await req.formData();
  const dateien = form.getAll("datei").filter((d): d is File => d instanceof File && d.size > 0);
  if (dateien.length === 0) return NextResponse.json({ fehler: "Keine Datei erhalten." }, { status: 400 });
  if (dateien.length > 20) return NextResponse.json({ fehler: "Höchstens 20 Seiten je Brief." }, { status: 413 });
  if (dateien.some((d) => d.size > AKTEN_GRENZE_BYTES)) {
    return NextResponse.json({ fehler: "Eine Datei ist zu groß (mehr als 40 MB)." }, { status: 413 });
  }

  const kanal = form.get("kanal") === "kamera" ? "kamera" : "upload";
  const angelegt = await legeBriefAn({
    dateien: await Promise.all(dateien.map(async (d) => ({ name: d.name, inhalt: new Uint8Array(await d.arrayBuffer()) }))),
    kanal,
    von: sitzung.name,
  });
  if (!angelegt.ok) return NextResponse.json({ fehler: angelegt.fehler }, { status: 415 });
  if (angelegt.doppelt) {
    return NextResponse.json({ ok: true, id: angelegt.id, doppelt: true });
  }

  const ausgewertet = await werteAus(angelegt.id, { wer: sitzung.name });
  return NextResponse.json({ ok: true, id: angelegt.id, auswertung: ausgewertet });
}
