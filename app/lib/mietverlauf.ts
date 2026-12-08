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
  konflikte: Array<{ monat: string; soll_alt: number; soll_neu: number; bezahlt: number }>;
}

export async function berichtigeSollstellungen(mvId: string): Promise<Berichtigung> {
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

  const ergebnis: Berichtigung = { angelegt: 0, berichtigt: 0, entfernt: 0, konflikte: [] };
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
      if (Math.abs(alt - soll.betrag) < 0.005) continue;
      const bezahlt = Number(s.bezahlt);
      if (bezahlt > soll.betrag + 0.005) {
        ergebnis.konflikte.push({ monat, soll_alt: alt, soll_neu: soll.betrag, bezahlt });
        continue;
      }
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
        ergebnis.konflikte.push({ monat: s.monat, soll_alt: Number(s.betrag), soll_neu: 0, bezahlt: Number(s.bezahlt) });
        continue;
      }
      await c.query(`DELETE FROM sollstellung WHERE id = $1`, [s.id]);
      ergebnis.entfernt++;
    }
  });

  return ergebnis;
}
