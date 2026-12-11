import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import {
  schlageBelegeVor,
  uebernehmeSichereBelege,
  markiereOhneBelegpflicht,
} from "@/lib/belegabgleich";

export const dynamic = "force-dynamic";

/**
 * Ohne Parameter: aktuelle Vorschlaege, ohne etwas festzuschreiben.
 *
 * Mit ?suche=<text>: Belege finden, um sie zu berichtigen
 * (PATCH /api/belege/<id>). Gesucht wird in Aussteller, Belegnummer und
 * Dateiname; eine Zahl wie 62,08 oder 62.08 findet auch den Betrag.
 * Gezeigt werden auch Belege, die als "außerhalb der Konten bezahlt"
 * markiert sind -- die erscheinen in keiner anderen Liste, und genau
 * dort steckte der Fehler, für den es diese Suche gibt. Nur lesen.
 */
export async function GET(anfrage: Request) {
  const url = new URL(anfrage.url);
  // ?offen=1: Belege ohne (volle) Zahlung -- vor allem solche ohne Betrag,
  // wie sie der Maileingang anlegt. Ohne Betrag findet der Abgleich sie nie.
  if (url.searchParams.get("offen") === "1") {
    const offen = await query(
      `SELECT bg.id, bg.aussteller, bg.belegnummer, bg.belegdatum::text,
              bg.betrag_brutto::text, bg.kostenart, bg.objekt_id,
              bg.bezahlt_ausserhalb, bg.dateiname, bg.angelegt_am::text,
              COALESCE((SELECT sum(bb.betrag) FROM belegbuchung bb
                         WHERE bb.beleg_id = bg.id), 0)::text AS zugeordnet
         FROM beleg bg
        WHERE bg.bezahlt_ausserhalb IS NULL
          AND (bg.betrag_brutto IS NULL
               OR abs(bg.betrag_brutto) - COALESCE((SELECT sum(bb.betrag) FROM belegbuchung bb
                                                     WHERE bb.beleg_id = bg.id), 0) > 0.005)
        ORDER BY bg.angelegt_am DESC
        LIMIT 300`,
      [],
    );
    return NextResponse.json({ belege: offen });
  }
  const suche = url.searchParams.get("suche")?.trim();
  if (!suche) {
    return NextResponse.json({ vorschlaege: await schlageBelegeVor() });
  }
  const zahl = /^\d{1,7}([.,]\d{1,2})?$/.test(suche)
    ? Number(suche.replace(",", "."))
    : null;
  const belege = await query(
    `SELECT bg.id, bg.aussteller, bg.belegnummer, bg.belegdatum::text,
            bg.betrag_brutto::text, bg.kostenart, bg.objekt_id,
            bg.bezahlt_ausserhalb, bg.dateiname,
            COALESCE((SELECT sum(bb.betrag) FROM belegbuchung bb
                       WHERE bb.beleg_id = bg.id), 0)::text AS zugeordnet
       FROM beleg bg
      WHERE bg.aussteller ILIKE $1 OR bg.belegnummer ILIKE $1
         OR bg.dateiname ILIKE $1
         OR ($2::numeric IS NOT NULL AND abs(bg.betrag_brutto - $2::numeric) < 0.005)
      ORDER BY bg.belegdatum DESC NULLS LAST
      LIMIT 50`,
    [`%${suche.slice(0, 80)}%`, zahl],
  );
  return NextResponse.json({ belege });
}

/**
 * Ohne Koerper: sichere Treffer uebernehmen und Mieteingaenge von der
 * Belegpflicht befreien.
 * Mit { buchung_id, beleg_id, betrag }: von Hand zuordnen.
 * Mit { buchung_id, kein_beleg_noetig, vermerk }: Bewegung als
 * belegfrei vermerken (Umbuchung, Privatentnahme).
 */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => null)) as {
    buchung_id?: string;
    beleg_id?: string;
    betrag?: number;
    kein_beleg_noetig?: boolean;
    vermerk?: string;
  } | null;

  if (!b?.buchung_id) {
    const ohnePflicht = await markiereOhneBelegpflicht();
    const abgleich = await uebernehmeSichereBelege();
    return NextResponse.json({ ohne_belegpflicht: ohnePflicht, ...abgleich });
  }

  if (b.kein_beleg_noetig) {
    if (!b.vermerk?.trim()) {
      return NextResponse.json(
        { fehler: "Ein Vermerk ist nötig — sonst weiß später niemand warum." },
        { status: 400 },
      );
    }
    await query(
      `UPDATE buchung SET beleg_nicht_noetig = true, beleg_vermerk = $2
        WHERE id = $1`,
      [b.buchung_id, b.vermerk.trim()],
    );
    return NextResponse.json({ ok: true });
  }

  if (!b.beleg_id || typeof b.betrag !== "number") {
    return NextResponse.json({ fehler: "beleg_id oder betrag fehlt" }, { status: 400 });
  }

  await query(
    `INSERT INTO belegbuchung (buchung_id, beleg_id, betrag, sicherheit, begruendung)
     VALUES ($1,$2,$3,'bestaetigt','Von Hand zugeordnet.')
     ON CONFLICT (buchung_id, beleg_id)
     DO UPDATE SET betrag = EXCLUDED.betrag, sicherheit = 'bestaetigt'`,
    [b.buchung_id, b.beleg_id, b.betrag],
  );
  return NextResponse.json({ ok: true });
}
