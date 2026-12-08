import { query, tx } from "./db";
import { planeMonate, type Anpassung, type Vertrag } from "./sollstellung";

/**
 * Sollstellungen eines Mietverhältnisses an seine Miethistorie angleichen.
 *
 * Der nächtliche Lauf legt nur an, was fehlt, und überschreibt nie (richtig
 * so: Was gestellt und vielleicht bezahlt ist, bleibt stehen). Wird aber
 * eine Mieterhöhung oder ein früherer Vertrag nachträglich eingetragen,
 * stehen für die vergangenen Monate die alten Beträge -- und die
 * Abweichung erscheint als Rückstand oder als Überzahlung, die keine ist.
 *
 * Hier wird deshalb nach jeder Änderung der Historie Monat für Monat
 * verglichen, was zu stellen WÄRE, mit dem, was gestellt IST:
 *
 * - fehlt ein Monat, wird er angelegt;
 * - weicht der Betrag ab, wird er berichtigt -- aber nur, wenn darauf
 *   nicht schon mehr bezahlt ist als der neue Betrag. Sonst würde eine
 *   Zahlung über ihre Forderung hinaus zugeordnet stehen; das bleibt als
 *   Konflikt stehen und wird gemeldet, nicht still gelöst;
 * - liegt ein Monat außerhalb der Laufzeit (Beginn verschoben, Ende
 *   eingetragen), wird er entfernt, wenn nichts darauf bezahlt ist.
 *
 * Jede Berichtigung schreibt den alten Betrag in die Notiz der
 * Sollstellung. Wer später fragt, warum März plötzlich 630 statt 620
 * kostet, findet es dort.
 */

export interface Berichtigung {
  angelegt: number;
  berichtigt: number;
  entfernt: number;
  /** Zuordnungen, die über das Soll hinausgingen und gekürzt wurden. */
  freigegeben: number;
  freigegeben_betrag: number;
  konflikte: Array<{ monat: string; soll_alt: number; soll_neu: number; bezahlt: number }>;
}

/**
 * freigeben: Steht auf einem Monat mehr Geld zugeordnet, als der Monat nach
 * Historie kostet, wird die Zuordnung um den Überschuss gekürzt -- die
 * jüngste zuerst. Das Geld verschwindet nicht: Es steht danach wieder als
 * offener Rest an seiner Buchung und kann dem richtigen Monat zugeordnet
 * werden. Ohne diese Option bleibt so ein Monat als Konflikt stehen.
 *
 * Anlass war Februar 2025 in Ludwigshafen: Auf einzelnen Sollstellungen
 * standen zwei Monatsmieten, weil Januar- und Februarmiete gemeinsam
 * ankamen und beide auf den Februar gebucht worden waren.
 */
export async function berichtigeSollstellungen(
  mvId: string,
  optionen: { freigeben?: boolean } = {},
): Promise<Berichtigung> {
  const v = (
    await query<Vertrag>(
      `SELECT mv.id, mv.beginn::text, mv.ende::text, mv.kaltmiete::text,
              mv.nebenkosten::text,
              (to_jsonb(mv) ->> 'moeblierungszuschlag') AS moeblierung,
              (to_jsonb(mv) ->> 'gesamtmiete') AS gesamtmiete,
              (to_jsonb(mv) ->> 'abrechnung_ab') AS abrechnung_ab,
              k.anzeigename AS kontakt_name, e.bezeichnung AS einheit
         FROM mietverhaeltnis mv
         JOIN kontakt k ON k.id = mv.kontakt_id
         JOIN einheit e ON e.id = mv.einheit_id
        WHERE mv.id = $1
          AND COALESCE(to_jsonb(mv) ->> 'status', 'aktiv') IN ('aktiv','gekuendigt','beendet')`,
      [mvId],
    )
  )[0];

  const ergebnis: Berichtigung = {
    angelegt: 0, berichtigt: 0, entfernt: 0, freigegeben: 0, freigegeben_betrag: 0, konflikte: [],
  };
  if (!v) return ergebnis;

  const anpassungen = await query<Anpassung>(
    `SELECT mietverhaeltnis_id, gilt_ab::text, kaltmiete::text, nebenkosten::text,
            moeblierungszuschlag::text AS moeblierung, gesamtmiete::text, grund
       FROM mietanpassung WHERE mietverhaeltnis_id = $1 ORDER BY gilt_ab`,
    [mvId],
  );

  const jetzt = new Date();
  const grenze = new Date(Date.UTC(jetzt.getUTCFullYear(), jetzt.getUTCMonth(), 1));
  const plan = new Map(planeMonate(v, anpassungen, grenze).map((m) => [m.monat, m]));

  const heute = jetzt.toISOString().slice(0, 10);

  await tx(async (c) => {
    const ist = (
      await c.query<{ id: string; monat: string; betrag: string; notizen: string | null; bezahlt: string }>(
        `SELECT s.id, s.monat::text, s.betrag::text, s.notizen,
                COALESCE((SELECT sum(z.betrag) FROM zuordnung z WHERE z.sollstellung_id = s.id), 0)::text AS bezahlt
           FROM sollstellung s WHERE s.mietverhaeltnis_id = $1`,
        [mvId],
      )
    ).rows;
    const istNachMonat = new Map(ist.map((s) => [s.monat, s]));

    for (const [monat, soll] of plan) {
      const s = istNachMonat.get(monat);
      if (!s) {
        await c.query(
          `INSERT INTO sollstellung (mietverhaeltnis_id, monat, betrag, notizen)
           VALUES ($1,$2,$3,$4) ON CONFLICT (mietverhaeltnis_id, monat) DO NOTHING`,
          [mvId, monat, soll.betrag, soll.notiz],
        );
        ergebnis.angelegt++;
        continue;
      }
      const alt = Number(s.betrag);
      const bezahlt = Number(s.bezahlt);
      if (bezahlt > soll.betrag + 0.005) {
        if (!optionen.freigeben) {
          ergebnis.konflikte.push({ monat, soll_alt: alt, soll_neu: soll.betrag, bezahlt });
          continue;
        }
        await kuerze(c, s.id, bezahlt - soll.betrag, ergebnis);
      }
      if (Math.abs(alt - soll.betrag) < 0.005) continue;
      const vermerk = `Am ${heute} nach Miethistorie berichtigt, vorher ${alt.toFixed(2).replace(".", ",")} EUR.`;
      await c.query(
        `UPDATE sollstellung SET betrag = $2,
                notizen = trim(both ' ' FROM concat_ws(' ', notizen, $3::text))
          WHERE id = $1`,
        [s.id, soll.betrag, vermerk],
      );
      ergebnis.berichtigt++;
    }

    for (const s of ist) {
      if (plan.has(s.monat)) continue;
      // Nur bis zum laufenden Monat: Was später liegt, hat der Lauf nie
      // angelegt, und ein Vorgriff (z. B. Vorauszahlung) bleibt unberührt.
      if (s.monat > grenze.toISOString().slice(0, 10)) continue;
      if (Number(s.bezahlt) > 0.005) {
        if (!optionen.freigeben) {
          ergebnis.konflikte.push({ monat: s.monat, soll_alt: Number(s.betrag), soll_neu: 0, bezahlt: Number(s.bezahlt) });
          continue;
        }
        await kuerze(c, s.id, Number(s.bezahlt), ergebnis);
      }
      await c.query(`DELETE FROM sollstellung WHERE id = $1`, [s.id]);
      ergebnis.entfernt++;
    }
  });

  return ergebnis;
}

/** Zuordnungen einer Sollstellung um `ueberschuss` kürzen, jüngste Buchung zuerst. */
async function kuerze(
  c: { query: <T = unknown>(sql: string, p?: unknown[]) => Promise<{ rows: T[] }> },
  sollId: string,
  ueberschuss: number,
  ergebnis: Berichtigung,
): Promise<void> {
  let rest = Math.round(ueberschuss * 100) / 100;
  const zuordnungen = (
    await c.query<{ buchung_id: string; betrag: string }>(
      `SELECT z.buchung_id, z.betrag::text
         FROM zuordnung z JOIN buchung b ON b.id = z.buchung_id
        WHERE z.sollstellung_id = $1
        ORDER BY b.buchungstag DESC, b.id DESC`,
      [sollId],
    )
  ).rows;
  for (const z of zuordnungen) {
    if (rest < 0.005) break;
    const b = Number(z.betrag);
    if (b <= rest + 0.005) {
      await c.query(`DELETE FROM zuordnung WHERE buchung_id = $1 AND sollstellung_id = $2`, [z.buchung_id, sollId]);
      rest = Math.round((rest - b) * 100) / 100;
      ergebnis.freigegeben_betrag += b;
    } else {
      await c.query(
        `UPDATE zuordnung SET betrag = betrag - $3 WHERE buchung_id = $1 AND sollstellung_id = $2`,
        [z.buchung_id, sollId, rest],
      );
      ergebnis.freigegeben_betrag += rest;
      rest = 0;
    }
    ergebnis.freigegeben++;
  }
  ergebnis.freigegeben_betrag = Math.round(ergebnis.freigegeben_betrag * 100) / 100;
}
