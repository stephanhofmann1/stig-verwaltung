import { NextResponse } from "next/server";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { one, query } from "@/lib/db";
import { berichtigeSollstellungen } from "@/lib/mietverlauf";

export const dynamic = "force-dynamic";

/**
 * Miethistorie pflegen: welcher Betrag galt ab wann, und welcher Beleg sagt
 * das (Mietvertrag, Mieterhöhung, Zustimmung, Nachtrag).
 *
 * POST   { mietverhaeltnis_id, gilt_ab, kaltmiete?, nebenkosten?,
 *          moeblierungszuschlag?, gesamtmiete?, grund, beleg?, dokument_id? }
 *        legt an oder ersetzt den Stand ab diesem Tag.
 * DELETE { mietverhaeltnis_id, gilt_ab } nimmt einen Stand heraus.
 *
 * Nach jeder Änderung werden die Sollstellungen dieses Mietverhältnisses
 * angeglichen (lib/mietverlauf.ts). Die Antwort sagt, was sich geändert hat
 * und wo eine Zahlung einer Berichtigung im Weg steht.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATUM = /^\d{4}-\d{2}-\d{2}$/;

function betrag(x: unknown): number | null {
  if (x === null || x === undefined || x === "") return null;
  const n = typeof x === "number" ? x : Number(String(x).replace(",", "."));
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : NaN;
}

export async function POST(req: Request) {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || sitzung.rolle !== "verwalter") {
    return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  }
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const mv = String(b?.mietverhaeltnis_id ?? "");
  const giltAb = String(b?.gilt_ab ?? "");
  if (!UUID.test(mv) || !DATUM.test(giltAb)) {
    return NextResponse.json({ fehler: "mietverhaeltnis_id und gilt_ab (JJJJ-MM-TT) sind nötig." }, { status: 400 });
  }
  if (!(await one(`SELECT id FROM mietverhaeltnis WHERE id = $1`, [mv]))) {
    return NextResponse.json({ fehler: "Mietverhältnis nicht gefunden." }, { status: 404 });
  }

  const kalt = betrag(b?.kaltmiete);
  const nk = betrag(b?.nebenkosten);
  const moebl = betrag(b?.moeblierungszuschlag);
  const gesamt = betrag(b?.gesamtmiete);
  if ([kalt, nk, moebl, gesamt].some((x) => Number.isNaN(x))) {
    return NextResponse.json({ fehler: "Beträge als Zahl, nicht negativ." }, { status: 400 });
  }
  if (kalt === null && gesamt === null) {
    return NextResponse.json({ fehler: "Kaltmiete oder Gesamtmiete ist nötig." }, { status: 400 });
  }
  const grund = String(b?.grund ?? "").trim() || "vertrag";
  const beleg = String(b?.beleg ?? "").trim() || null;
  const dok = b?.dokument_id ? String(b.dokument_id) : null;
  if (dok && (!UUID.test(dok) || !(await one(`SELECT id FROM dokument WHERE id = $1`, [dok])))) {
    return NextResponse.json({ fehler: "Beleg-Dokument nicht gefunden." }, { status: 404 });
  }

  await query(
    `INSERT INTO mietanpassung (mietverhaeltnis_id, gilt_ab, kaltmiete, nebenkosten,
                                moeblierungszuschlag, gesamtmiete, grund, beleg, dokument_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (mietverhaeltnis_id, gilt_ab) DO UPDATE
        SET kaltmiete = EXCLUDED.kaltmiete, nebenkosten = EXCLUDED.nebenkosten,
            moeblierungszuschlag = EXCLUDED.moeblierungszuschlag,
            gesamtmiete = EXCLUDED.gesamtmiete, grund = EXCLUDED.grund,
            beleg = EXCLUDED.beleg, dokument_id = EXCLUDED.dokument_id`,
    [mv, giltAb, kalt, nk, moebl, gesamt, grund, beleg, dok],
  );

  // Ein Vertrag als Beleg gehört auch in die Akte des Mieters.
  if (dok) {
    await query(
      `UPDATE dokument SET mietverhaeltnis_id = $2
        WHERE id = $1 AND mietverhaeltnis_id IS NULL`,
      [dok, mv],
    );
  }

  const sollstellungen = await berichtigeSollstellungen(mv, {
    freigeben: b?.ueberzahlung_freigeben === true,
  });
  return NextResponse.json({ ok: true, sollstellungen });
}

export async function DELETE(req: Request) {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung || sitzung.rolle !== "verwalter") {
    return NextResponse.json({ fehler: "nicht berechtigt" }, { status: 403 });
  }
  const b = (await req.json().catch(() => null)) as Record<string, unknown> | null;
  const mv = String(b?.mietverhaeltnis_id ?? "");
  const giltAb = String(b?.gilt_ab ?? "");
  if (!UUID.test(mv) || !DATUM.test(giltAb)) {
    return NextResponse.json({ fehler: "mietverhaeltnis_id und gilt_ab sind nötig." }, { status: 400 });
  }
  await query(`DELETE FROM mietanpassung WHERE mietverhaeltnis_id = $1 AND gilt_ab = $2`, [mv, giltAb]);
  const sollstellungen = await berichtigeSollstellungen(mv);
  return NextResponse.json({ ok: true, sollstellungen });
}
