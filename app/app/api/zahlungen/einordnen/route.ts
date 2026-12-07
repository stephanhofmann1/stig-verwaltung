import { NextResponse } from "next/server";
import { query } from "@/lib/db";
import { EINNAHME_ARTEN, istEinnahmeArt, belegfrei } from "@/lib/einnahmeart";

export const dynamic = "force-dynamic";

/**
 * Einen Eingang einordnen, der keine Miete ist.
 *
 * POST { buchung_id, art, vermerk }: Kaution, Darlehen, Einlage,
 * Umbuchung, Erstattung, Miete ohne Sollstellung oder Sonstiges. Der
 * Eingang verlässt damit die Prüfliste und hält die Mahnfreigabe nicht
 * mehr auf. Ein Vermerk ist Pflicht -- sonst weiß später niemand, warum.
 *
 * POST { buchung_id, aufheben: true }: Einordnung zurücknehmen.
 */
export async function POST(req: Request) {
  const b = (await req.json().catch(() => null)) as {
    buchung_id?: string;
    art?: string;
    vermerk?: string;
    aufheben?: boolean;
  } | null;

  if (!b?.buchung_id) {
    return NextResponse.json({ fehler: "buchung_id fehlt" }, { status: 400 });
  }

  if (b.aufheben) {
    await query(
      `UPDATE buchung
          SET einnahme_art = NULL, einnahme_vermerk = NULL
        WHERE id = $1`,
      [b.buchung_id],
    );
    return NextResponse.json({ ok: true });
  }

  if (!istEinnahmeArt(b.art)) {
    return NextResponse.json(
      { fehler: `Unbekannte Art. Erlaubt: ${Object.keys(EINNAHME_ARTEN).join(", ")}` },
      { status: 400 },
    );
  }
  const vermerk = b.vermerk?.trim();
  if (!vermerk) {
    return NextResponse.json(
      { fehler: "Ein Vermerk ist nötig — sonst weiß später niemand warum." },
      { status: 400 },
    );
  }

  // Nur Eingänge, die nicht schon vollständig einer Miete zugeordnet sind.
  // Ist ein Teil zugeordnet ("Miete und Kaution" in einer Überweisung),
  // gilt die Einordnung für den nicht zugeordneten Rest.
  const r = await query<{ id: string }>(
    `UPDATE buchung b
        SET einnahme_art = $2,
            einnahme_vermerk = $3,
            beleg_nicht_noetig = CASE WHEN $4::boolean THEN true ELSE b.beleg_nicht_noetig END,
            beleg_vermerk = CASE WHEN $4::boolean AND NOT b.beleg_nicht_noetig
                                 THEN $5 ELSE b.beleg_vermerk END
      WHERE b.id = $1
        AND b.betrag > 0
        AND b.betrag > COALESCE(
              (SELECT sum(z.betrag) FROM zuordnung z WHERE z.buchung_id = b.id), 0)
      RETURNING b.id`,
    [b.buchung_id, b.art, vermerk, belegfrei(b.art),
     `${EINNAHME_ARTEN[b.art]}: ${vermerk}`],
  );
  if (r.length === 0) {
    return NextResponse.json(
      { fehler: "Kein Eingang mit offenem Rest unter dieser Kennung." },
      { status: 409 },
    );
  }
  return NextResponse.json({ ok: true });
}
