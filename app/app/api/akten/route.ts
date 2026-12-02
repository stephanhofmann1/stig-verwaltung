import { NextResponse } from "next/server";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { one } from "@/lib/db";
import {
  AKTEN_GRENZE_BYTES,
  baueBaum,
  dokumenteImOrdner,
  legeInAkten,
  normalisiereOrdner,
  ordnerAusRelativpfad,
  ordnerZaehlung,
  pruefeAktendatei,
  sucheInAkten,
} from "@/lib/akten";
import { leseAngabe } from "@/lib/akten-angabe";

export const dynamic = "force-dynamic";

/**
 * Die Akten (lib/akten.ts): Baum und Inhalt eines Ordners lesen, Dateien
 * hochladen -- einzeln oder als ganzer Ordner.
 *
 * Beim Ordner-Upload schickt der Browser je Datei ihren relativen Pfad
 * mit ("Gewerbe/Vertrag.pdf"). Daraus wird der Ordner in den Akten; die
 * Datei selbst liegt wie jede andere unter ihrem Hash.
 *
 * Beim Import mit Sortierplan (lib/sortierplan.ts) kommt je Datei statt
 * des Pfads eine "angabe" mit: Zielordner, Bezeichnung, Art und Datum.
 * Dann zählt der Zielordner aus der Angabe, nicht der Pfad in iCloud.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** "allgemein" oder ein Haus dieses Mandanten -- sonst null. */
async function bereichPruefen(roh: string | null): Promise<string | null> {
  const b = (roh ?? "allgemein").trim();
  if (b === "allgemein") return b;
  if (!UUID.test(b)) return null;
  const o = await one<{ id: string }>(`SELECT id FROM objekt WHERE id = $1`, [b]);
  return o ? o.id : null;
}

export async function GET(req: Request) {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || sitzung.rolle === "mieter") {
    return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  }
  const url = new URL(req.url);
  const bereich = await bereichPruefen(url.searchParams.get("bereich"));
  if (!bereich) return NextResponse.json({ fehler: "Unbekannter Bereich." }, { status: 404 });

  const suche = url.searchParams.get("suche");
  if (suche && suche.trim()) {
    const nurBereich = url.searchParams.get("ueberall") === "1" ? null : bereich;
    return NextResponse.json({ treffer: await sucheInAkten(suche, nurBereich) });
  }

  const ordner = normalisiereOrdner(url.searchParams.get("ordner"));
  const [zaehlung, dokumente] = await Promise.all([
    ordnerZaehlung(bereich),
    dokumenteImOrdner(bereich, ordner),
  ]);
  return NextResponse.json({ baum: baueBaum(zaehlung), dokumente });
}

export async function POST(req: Request) {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || sitzung.rolle !== "verwalter") {
    return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  }
  if (!(req.headers.get("content-type") ?? "").includes("multipart/form-data")) {
    return NextResponse.json({ fehler: "Erwartet wird ein Formular mit Dateien." }, { status: 415 });
  }

  const form = await req.formData();
  const bereich = await bereichPruefen(String(form.get("bereich") ?? "allgemein"));
  if (!bereich) return NextResponse.json({ fehler: "Unbekannter Bereich." }, { status: 404 });
  const ziel = normalisiereOrdner(String(form.get("ordner") ?? ""));
  const quelle = form.get("quelle") === "import" ? "import" : "upload";

  const dateien = form.getAll("datei").filter((d): d is File => d instanceof File);
  const pfade = form.getAll("pfad").map((p) => String(p));
  const angaben = form.getAll("angabe").map((a) => leseAngabe(a));
  if (dateien.length === 0) return NextResponse.json({ fehler: "Keine Datei erhalten." }, { status: 400 });
  if (dateien.length > 50) {
    return NextResponse.json({ fehler: "Höchstens 50 Dateien je Schritt." }, { status: 413 });
  }

  const ergebnisse: Array<{ name: string; ok: boolean; neu?: boolean; ordner?: string; fehler?: string }> = [];
  for (let i = 0; i < dateien.length; i++) {
    const d = dateien[i];
    const relativ = pfade[i] || d.name;
    if (d.size > AKTEN_GRENZE_BYTES) {
      ergebnisse.push({ name: relativ, ok: false, fehler: "Zu groß." });
      continue;
    }
    const inhalt = new Uint8Array(await d.arrayBuffer());
    const p = pruefeAktendatei(inhalt, d.name);
    if (!p.ok) {
      ergebnisse.push({ name: relativ, ok: false, fehler: p.fehler });
      continue;
    }
    const angabe = angaben[i] ?? null;
    const ordner = angabe ? angabe.ordner : ordnerAusRelativpfad(ziel, relativ);
    try {
      const r = await legeInAkten({
        objekt_id: bereich === "allgemein" ? null : bereich,
        ordner,
        art: angabe?.art ?? undefined,
        bezeichnung: angabe?.bezeichnung ?? null,
        dokumentdatum: angabe?.datum ?? null,
        dateiname: d.name,
        inhalt,
        mime: p.mime,
        endung: p.endung,
        quelle,
      });
      ergebnisse.push({ name: relativ, ok: true, neu: r.neu, ordner: r.neu ? ordner : r.ordner });
    } catch (e) {
      ergebnisse.push({ name: relativ, ok: false, fehler: (e as Error).message });
    }
  }
  return NextResponse.json({ ergebnisse });
}
