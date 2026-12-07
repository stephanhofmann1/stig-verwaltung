import { NextResponse } from "next/server";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { darfSchreiben } from "@/lib/dokumente";
import { one } from "@/lib/db";
import {
  ausEntwurf,
  BRIEFARTEN,
  EINSCHREIBEN,
  legeAn,
  type Briefart,
} from "@/lib/briefe";
import type { Einschreiben } from "@/lib/letterxpress";

export const dynamic = "force-dynamic";

/**
 * Briefe anlegen. Versendet nichts.
 *
 * Zwei Wege herein:
 *   - multipart/form-data mit einer PDF (Abrechnung, fertiger Brief)
 *   - JSON { aus_entwurf: <nachricht_id> }: ein Mail-Entwurf wird zum
 *     Brief gesetzt, die Mail-Fassung verworfen
 *
 * In beiden Fällen entsteht ein Entwurf. Probelauf und Versand laufen
 * über /api/briefe/[id].
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const fehler = (text: string, status = 400) => NextResponse.json({ fehler: text }, { status });

export async function POST(req: Request) {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || !darfSchreiben(sitzung.rolle)) return fehler("nicht berechtigt", 403);

  const typ = req.headers.get("content-type") ?? "";

  if (typ.includes("application/json")) {
    const body = (await req.json().catch(() => ({}))) as { aus_entwurf?: string };
    const id = String(body.aus_entwurf ?? "");
    if (!UUID.test(id)) return fehler("aus_entwurf ist keine Kennung.");
    try {
      const b = await ausEntwurf(id, sitzung.name);
      return NextResponse.json({ ok: true, id: b.id, anschrift: b.anschrift });
    } catch (e) {
      return fehler((e as Error).message, 422);
    }
  }

  if (!typ.includes("multipart/form-data")) {
    return fehler("Erwartet wird ein Formular mit Datei oder JSON mit aus_entwurf.", 415);
  }

  const form = await req.formData();
  const datei = form.get("datei");
  if (!(datei instanceof File) || datei.size === 0) return fehler("Keine Datei erhalten.");

  const art = String(form.get("art") ?? "sonstiges") as Briefart;
  if (!BRIEFARTEN.includes(art)) return fehler("Unbekannte Briefart.");
  const einschreiben = String(form.get("einschreiben") ?? "einwurf") as Einschreiben;
  if (!EINSCHREIBEN.includes(einschreiben)) return fehler("Unbekannte Einschreibenart.");

  let mietverhaeltnisId: string | null = String(form.get("mietverhaeltnis_id") ?? "").trim() || null;
  if (mietverhaeltnisId) {
    if (!UUID.test(mietverhaeltnisId)) return fehler("mietverhaeltnis_id ist keine Kennung.");
    // Über query(): ein fremdes Mietverhältnis ist hier nicht vorhanden.
    const da = await one<{ id: string }>(`SELECT id FROM mietverhaeltnis WHERE id = $1`, [mietverhaeltnisId]);
    if (!da) return fehler("Mietverhältnis nicht gefunden.", 404);
    mietverhaeltnisId = da.id;
  }

  const betreff = String(form.get("betreff") ?? "").trim() || datei.name.replace(/\.pdf$/i, "");

  try {
    const b = await legeAn({
      inhalt: new Uint8Array(await datei.arrayBuffer()),
      dateiname: datei.name.slice(0, 200) || "brief.pdf",
      art,
      betreff,
      einschreiben,
      farbe: form.get("farbe") !== "nein",
      duplex: form.get("duplex") !== "nein",
      mietverhaeltnisId,
      wer: sitzung.name,
    });
    return NextResponse.json({ ok: true, id: b.id, anschrift: b.anschrift });
  } catch (e) {
    return fehler((e as Error).message, 422);
  }
}
