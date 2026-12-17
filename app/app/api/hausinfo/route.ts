import { NextResponse } from "next/server";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { one, query } from "@/lib/db";
import { schluesselVorhanden, verschluessele } from "@/lib/fints/geheimnis";
import { leseHausinhalt } from "@/lib/mieterzugang";

export const dynamic = "force-dynamic";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const nein = (fehler: string, status = 400) => NextResponse.json({ fehler }, { status });

/**
 * Hausinfos: WLAN, Türcodes, Müll, Notfall (db/050).
 *
 * Der Inhalt liegt verschlüsselt. Entschlüsselt geht er nur an den Mieter,
 * für den er gilt, und hier an Verwalter -- auf Abruf, damit Türcodes nicht
 * in jeder Objektseite mitgeschickt werden.
 */
export async function GET(req: Request) {
  const sitzung = await angemeldeteSitzung();
  if (sitzung?.rolle !== "verwalter") return nein("nicht berechtigt", 403);
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const z = UUID.test(id)
    ? await one<{ inhalt: Buffer }>(`SELECT inhalt FROM hausinfo WHERE id = $1`, [id])
    : null;
  if (!z) return nein("nicht gefunden", 404);
  try {
    const t = leseHausinhalt(z.inhalt);
    return NextResponse.json({ text: t.de, text_en: t.en }, { headers: { "Cache-Control": "no-store" } });
  } catch {
    return nein("Der Eintrag lässt sich nicht entschlüsseln. Bitte neu anlegen.", 409);
  }
}

export async function POST(req: Request) {
  const sitzung = await angemeldeteSitzung();
  if (sitzung?.rolle !== "verwalter") return nein("nicht berechtigt", 403);
  if (!schluesselVorhanden()) return nein("Auf dem Server fehlt der Schlüssel zum Verschlüsseln.", 409);

  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const id = b?.id ? String(b.id) : null;
  const objekt = String(b?.objekt_id ?? "");
  const titel = String(b?.titel ?? "").trim().slice(0, 80);
  const titelEn = String(b?.titel_en ?? "").trim().slice(0, 80) || null;
  const text = String(b?.text ?? "").trim().slice(0, 4000);
  const textEn = String(b?.text_en ?? "").trim().slice(0, 4000) || null;
  const einheiten = Array.isArray(b?.einheiten) ? [...new Set(b.einheiten.map(String))] : [];
  if ((id && !UUID.test(id)) || !UUID.test(objekt) || !einheiten.every((e) => UUID.test(e))) {
    return nein("Ungültige Angaben.");
  }
  if (!titel || !text) return nein("Titel und Text sind nötig.");
  if (!(await one(`SELECT id FROM objekt WHERE id = $1`, [objekt]))) return nein("Objekt nicht gefunden.", 404);
  if (einheiten.length > 0) {
    const z = await one<{ n: string }>(
      `SELECT count(*) AS n FROM einheit WHERE objekt_id = $1 AND id = ANY($2::uuid[])`,
      [objekt, einheiten],
    );
    if (Number(z?.n) !== einheiten.length) return nein("Eine Einheit gehört nicht zu diesem Haus.");
  }

  const inhalt = verschluessele(JSON.stringify({ de: text, en: textEn }));
  const fuer = einheiten.length > 0 ? einheiten : null;
  const zeile = id
    ? await one<{ id: string }>(
        `UPDATE hausinfo SET titel = $3, titel_en = $4, inhalt = $5, einheiten = $6::uuid[],
                geaendert_von = $7, geaendert_am = now()
          WHERE id = $1 AND objekt_id = $2 RETURNING id`,
        [id, objekt, titel, titelEn, inhalt, fuer, sitzung.name],
      )
    : await one<{ id: string }>(
        `INSERT INTO hausinfo (objekt_id, titel, titel_en, inhalt, einheiten, geaendert_von, sortierung)
         VALUES ($1, $2, $3, $4, $5::uuid[], $6,
                 COALESCE((SELECT max(sortierung) + 1 FROM hausinfo WHERE objekt_id = $1), 0))
         RETURNING id`,
        [objekt, titel, titelEn, inhalt, fuer, sitzung.name],
      );
  return zeile ? NextResponse.json({ ok: true, id: zeile.id }) : nein("nicht gefunden", 404);
}

export async function DELETE(req: Request) {
  const sitzung = await angemeldeteSitzung();
  if (sitzung?.rolle !== "verwalter") return nein("nicht berechtigt", 403);
  const b = (await req.json().catch(() => null)) as { id?: unknown } | null;
  const id = String(b?.id ?? "");
  if (!UUID.test(id)) return nein("nicht gefunden", 404);
  const weg = await query(`DELETE FROM hausinfo WHERE id = $1 RETURNING id`, [id]);
  return weg.length > 0 ? NextResponse.json({ ok: true }) : nein("nicht gefunden", 404);
}
