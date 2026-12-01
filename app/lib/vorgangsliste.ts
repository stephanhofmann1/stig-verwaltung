import { query } from "./db";
import type { Kategorie, VorgangStatus } from "./typen";

/**
 * Vorgänge als Zeilen -- für die Liste unter /vorgaenge und überall dort,
 * wo Vorgänge zu etwas anderem gehören: zur Einheit, zum Haus, zum
 * Mietverhältnis.
 *
 * WARUM EINE GEMEINSAME ABFRAGE (01.12.2026)
 *
 * Beim Durchklicken der Plattform fiel auf: Von einem Mieter, einer
 * Einheit oder einem Haus führte kein Weg zu den Vorgängen, die sie
 * betreffen. Wer wissen wollte, ob mit Wohnung 1 gerade etwas läuft,
 * musste die Vorgangsliste durchsehen. Jetzt stehen die Vorgänge auf
 * diesen Seiten mit -- in derselben Zeile wie in der Liste, aus derselben
 * Abfrage. Zwei Abfragen hiessen zwei Darstellungen derselben Sache, und
 * eine davon wäre irgendwann anders.
 */

export interface VorgangZeileDaten {
  id: string;
  nummer: number;
  betreff: string;
  kategorie: Kategorie;
  status: VorgangStatus;
  heikel: boolean;
  frist: string | null;
  geaendert_am: string;
  kontakt_name: string | null;
  objekt_name: string | null;
  einheit_name: string | null;
  anzahl_nachrichten: number;
  offene_entwuerfe: number;
  letzte_richtung: "ein" | "aus" | null;
  letzte_von: string | null;
  letzte_text: string | null;
  letzte_am: string | null;
}

/**
 * Der gemeinsame Teil: Spalten und Verknüpfungen. Wer ihn benutzt, hängt
 * sein eigenes WHERE, ORDER BY und LIMIT an.
 */
export const VORGANG_ZEILE_SQL = `
    SELECT v.id, v.nummer, v.betreff, v.kategorie, v.status, v.heikel,
           v.frist::text, v.geaendert_am,
           k.anzeigename AS kontakt_name,
           o.name AS objekt_name,
           e.bezeichnung AS einheit_name,
           (SELECT count(*) FROM nachricht n
             WHERE n.vorgang_id = v.id AND n.status <> 'verworfen')::int
             AS anzahl_nachrichten,
           (SELECT count(*) FROM nachricht n
             WHERE n.vorgang_id = v.id AND n.status = 'entwurf')::int
             AS offene_entwuerfe,
           l.richtung AS letzte_richtung,
           l.von_name AS letzte_von,
           l.koerper_text AS letzte_text,
           COALESCE(l.gesendet_am, l.empfangen_am, l.angelegt_am) AS letzte_am
      FROM vorgang v
      LEFT JOIN kontakt k ON k.id = v.kontakt_id
      LEFT JOIN objekt o ON o.id = v.objekt_id
      LEFT JOIN einheit e ON e.id = v.einheit_id
      -- Die juengste Nachricht, die kein Entwurf ist: Ihr Anfang steht
      -- als Vorschau in der Zeile. Gekuerzt, weil die Vorschau nur den
      -- neuen Teil braucht -- der Rest ist meist der zitierte Verlauf.
      LEFT JOIN LATERAL (
        SELECT n.richtung, n.von_name, left(n.koerper_text, 4000) AS koerper_text,
               n.gesendet_am, n.empfangen_am, n.angelegt_am
          FROM nachricht n
         WHERE n.vorgang_id = v.id AND n.status NOT IN ('verworfen', 'entwurf')
         ORDER BY n.angelegt_am DESC
         LIMIT 1
      ) l ON true
`;

/** Offene zuerst, dann was zuletzt in Bewegung war. */
export const VORGANG_REIHENFOLGE = `ORDER BY (v.status = 'erledigt'), v.geaendert_am DESC`;

/** Wie viele Vorgänge auf einer Seite wie der Einheit mitstehen. */
export const KURZLISTE_GRENZE = 8;

/**
 * Vorgänge zu einer Einheit: was an ihr selbst hängt und was mit ihren
 * Mietern läuft (auch ohne Einheit im Vorgang -- die meisten Mails von
 * Mietern kommen ohne Zimmernummer).
 */
export async function vorgaengeZurEinheit(einheitId: string): Promise<VorgangZeileDaten[]> {
  return query<VorgangZeileDaten>(
    `${VORGANG_ZEILE_SQL}
      WHERE v.einheit_id = $1
         OR v.kontakt_id IN (SELECT mv.kontakt_id FROM mietverhaeltnis mv WHERE mv.einheit_id = $1)
      ${VORGANG_REIHENFOLGE}
      LIMIT ${KURZLISTE_GRENZE + 1}`,
    [einheitId],
  );
}

/**
 * Vorgänge zu einem Mietverhältnis: alles mit diesem Mieter, dazu was
 * seit Beginn des Mietverhältnisses an seiner Einheit hängt (der
 * Handwerker für sein Zimmer). Ältere Vorgänge der Einheit gehören zu
 * einem Vormieter und bleiben weg.
 */
export async function vorgaengeZumMietverhaeltnis(
  kontaktId: string,
  einheitId: string,
  beginn: string,
): Promise<VorgangZeileDaten[]> {
  return query<VorgangZeileDaten>(
    `${VORGANG_ZEILE_SQL}
      WHERE v.kontakt_id = $1
         OR (v.einheit_id = $2 AND v.angelegt_am >= $3::date)
      ${VORGANG_REIHENFOLGE}
      LIMIT ${KURZLISTE_GRENZE + 1}`,
    [kontaktId, einheitId, beginn],
  );
}

/** Die offenen Vorgänge eines Hauses. */
export async function offeneVorgaengeZumObjekt(objektId: string): Promise<VorgangZeileDaten[]> {
  return query<VorgangZeileDaten>(
    `${VORGANG_ZEILE_SQL}
      WHERE v.objekt_id = $1 AND v.status <> 'erledigt'
      ${VORGANG_REIHENFOLGE}
      LIMIT ${KURZLISTE_GRENZE + 1}`,
    [objektId],
  );
}
