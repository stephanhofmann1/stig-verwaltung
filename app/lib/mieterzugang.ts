import { createHash, randomBytes, randomInt } from "node:crypto";
import { one, pool, query } from "./db";
import { angemeldeteSitzung } from "./anmeldung";
import type { Sitzung } from "./sitzung";
import { entschluessele } from "./fints/geheimnis";

/**
 * Persönliche Einladung in den Mieterbereich (db/050).
 *
 * Die Verwaltung erzeugt einen Code zu einem Mietverhältnis. Der Mieter
 * trägt eine Adresse seiner Wahl ein und bestätigt sie. Erst die
 * Bestätigung öffnet den Zugang. Alles, was ohne Anmeldung aufrufbar ist,
 * läuft über die SECURITY-DEFINER-Funktionen aus db/050.
 */

export const EINLADUNG_TAGE = 14;

/** Ohne 0/O, 1/I/L: Der Code steht auch im Brief und wird abgetippt. */
const ZEICHEN = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
const LAENGE = 12;

export function neuerCode(): string {
  let c = "";
  for (let i = 0; i < LAENGE; i++) c += ZEICHEN[randomInt(ZEICHEN.length)];
  return c.replace(/(.{4})(?=.)/g, "$1-");
}

/** "k7qm 2xf4-…" → "K7QM2XF4…", oder null, wenn es kein Code sein kann. */
export function normalisiereCode(roh: string): string | null {
  const c = roh.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return c.length === LAENGE && [...c].every((z) => ZEICHEN.includes(z)) ? c : null;
}

const hashe = (s: string) => createHash("sha256").update(s).digest("hex");

export function pruefeEmail(roh: string): string | null {
  const e = roh.trim().toLowerCase();
  return e.length <= 160 && /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[a-z]{2,}$/.test(e) ? e : null;
}

// --- Verwaltung ------------------------------------------------------------

/** Legt eine neue Einladung an. Ältere, noch offene gelten danach nicht mehr. */
export async function ladeEin(mv: string, wer: string): Promise<{ code: string; ablauf: string } | null> {
  const code = neuerCode();
  const z = await one<{ ablauf: string }>(
    `WITH ziel AS (
       SELECT id FROM mietverhaeltnis
        WHERE id = $1 AND status <> 'beendet' AND (ende IS NULL OR ende >= current_date)
     ), alt AS (
       UPDATE mieter_einladung SET ablauf = now()
        WHERE mietverhaeltnis_id IN (SELECT id FROM ziel)
          AND eingeloest_am IS NULL AND ablauf > now()
     )
     INSERT INTO mieter_einladung (mietverhaeltnis_id, code_hash, ablauf, angelegt_von)
     SELECT id, $2, now() + make_interval(days => $3::int), $4 FROM ziel
     RETURNING ablauf::text`,
    [mv, hashe(normalisiereCode(code)!), EINLADUNG_TAGE, wer],
  );
  return z ? { code, ablauf: z.ablauf } : null;
}

/** Sperrt den Zugang: keine Anmeldung, keine laufende Sitzung, keine Einladung. */
export async function sperre(mv: string): Promise<boolean> {
  const z = await one<{ id: string }>(
    `WITH e AS (
       UPDATE mieter_einladung SET ablauf = now()
        WHERE mietverhaeltnis_id = $1 AND eingeloest_am IS NULL AND ablauf > now()
     ), t AS (
       UPDATE mieter_zugang SET ablauf = now()
        WHERE mietverhaeltnis_id = $1 AND eingeloest_am IS NULL AND ablauf > now()
     )
     UPDATE mietverhaeltnis SET mieter_gesperrt_am = now() WHERE id = $1 RETURNING id`,
    [mv],
  );
  return z !== null;
}

/**
 * Hebt die Sperre auf. Selbst eingetragene Adressen werden dabei entfernt:
 * Gesperrt wird, wenn die falsche Person hineinkam -- ihre Adresse darf
 * danach nicht wieder öffnen. Der richtige Mieter bekommt eine neue
 * Einladung. Was die Verwaltung selbst am Kontakt eingetragen hat, bleibt.
 */
export async function entsperre(mv: string): Promise<boolean> {
  const z = await one<{ id: string }>(
    `WITH l AS (
       DELETE FROM mieter_login WHERE mietverhaeltnis_id = $1 RETURNING email, am_kontakt_ergaenzt
     ), k AS (
       DELETE FROM kontakt_email ke USING mietverhaeltnis m
        WHERE m.id = $1 AND ke.kontakt_id = m.kontakt_id AND lower(ke.email) IN (SELECT email FROM l WHERE am_kontakt_ergaenzt)
     )
     UPDATE mietverhaeltnis SET mieter_entsperrt_am = now() WHERE id = $1 RETURNING id`,
    [mv],
  );
  return z !== null;
}

export async function zeigeZahlungen(mv: string, zeigen: boolean): Promise<boolean> {
  return (await one(
    `UPDATE mietverhaeltnis SET mieter_sieht_zahlungen = $2 WHERE id = $1 RETURNING id`,
    [mv, zeigen],
  )) !== null;
}

export interface ZugangStand {
  id: string;
  mieter: string;
  rufname: string | null;
  einheit: string;
  objekt: string;
  objekt_id: string;
  telefon: string | null;
  logins: string[] | null;
  zuletzt: string | null;
  eingeladen_bis: string | null;
  gesperrt: boolean;
  sieht_zahlungen: boolean;
  /** Monate, die der Mieter als offen oder teilweise bezahlt sähe. */
  offene_monate: number;
  beginn: string;
}

/** Stand je laufendem oder kommendem Mietverhältnis. */
export async function zugangsstand(f: { mv?: string; objekt?: string }): Promise<ZugangStand[]> {
  return query<ZugangStand>(
    `SELECT mv.id, k.anzeigename AS mieter, k.rufname, e.bezeichnung AS einheit,
            o.name AS objekt, o.id AS objekt_id, mv.beginn::text,
            COALESCE((SELECT kt.nummer_e164 FROM kontakt_telefon kt
                       WHERE kt.kontakt_id = k.id
                       ORDER BY kt.whatsapp_ok DESC, kt.nummer_e164 LIMIT 1), k.telefon) AS telefon,
            (SELECT array_agg(ml.email ORDER BY ml.email) FROM mieter_login ml
              WHERE ml.mietverhaeltnis_id = mv.id) AS logins,
            (SELECT max(mz.eingeloest_am)::text FROM mieter_zugang mz
              WHERE mz.mietverhaeltnis_id = mv.id) AS zuletzt,
            (SELECT max(me.ablauf)::text FROM mieter_einladung me
              WHERE me.mietverhaeltnis_id = mv.id AND me.eingeloest_am IS NULL
                AND me.ablauf > now()) AS eingeladen_bis,
            mieter_gesperrt(mv) AS gesperrt,
            mv.mieter_sieht_zahlungen AS sieht_zahlungen,
            (SELECT count(*) FROM (
                SELECT s.betrag, s.monat,
                       COALESCE((SELECT sum(z.betrag) FROM zuordnung z WHERE z.sollstellung_id = s.id), 0) AS da
                  FROM sollstellung s
                 WHERE s.mietverhaeltnis_id = mv.id
                   AND o.zahlungsdaten_ab IS NOT NULL
                   AND s.monat >= date_trunc('month', o.zahlungsdaten_ab)
                   AND s.monat < date_trunc('month', current_date)
                 ORDER BY s.monat DESC LIMIT 6) m
              WHERE m.betrag - m.da >= 1)::int AS offene_monate
       FROM mietverhaeltnis mv
       JOIN kontakt k ON k.id = mv.kontakt_id
       JOIN einheit e ON e.id = mv.einheit_id
       JOIN objekt  o ON o.id = e.objekt_id
      WHERE ($1::uuid IS NULL OR mv.id = $1)
        AND ($2::uuid IS NULL OR o.id = $2)
        AND mv.status <> 'beendet'
        AND (mv.ende IS NULL OR mv.ende >= current_date)
      ORDER BY o.name, e.bezeichnung`,
    [f.mv ?? null, f.objekt ?? null],
  );
}

// --- Mieter, noch ohne Anmeldung -------------------------------------------

export interface Einladung {
  anzeigename: string;
  rufname: string | null;
  einheit: string;
  objekt: string;
  beginn: string;
  offen: boolean;
}

export async function siehEinladung(code: string): Promise<Einladung | null> {
  const c = normalisiereCode(code);
  if (!c) return null;
  const r = await pool.query<Einladung>(
    `SELECT anzeigename, rufname, einheit, objekt, beginn::text, offen
       FROM mieter_einladung_ansehen($1)`,
    [hashe(c)],
  );
  return r.rows[0] ?? null;
}

export async function trageEmailEin(code: string, email: string): Promise<
  | { ergebnis: "ok"; token: string; mandant: string; anzeigename: string }
  | { ergebnis: "ungueltig" | "zu_oft" | "vergeben" }
> {
  const c = normalisiereCode(code);
  if (!c) return { ergebnis: "ungueltig" };
  const token = randomBytes(32).toString("base64url");
  const r = await pool.query<{ ergebnis: "ok" | "ungueltig" | "zu_oft" | "vergeben"; mandant_id: string; anzeigename: string }>(
    `SELECT ergebnis, mandant_id, anzeigename FROM mieter_einladung_email($1, $2, $3)`,
    [hashe(c), email, hashe(token)],
  );
  const z = r.rows[0];
  if (z?.ergebnis === "ok") {
    return { ergebnis: "ok", token, mandant: z.mandant_id, anzeigename: z.anzeigename };
  }
  return { ergebnis: z?.ergebnis ?? "ungueltig" };
}

// --- Mieter, angemeldet ----------------------------------------------------

/** Auszug und Sperre wirken sofort, auch wenn das Cookie noch gültig ist. */
export async function sitzungGilt(s: Sitzung): Promise<boolean> {
  if (s.rolle !== "mieter" || !s.mietverhaeltnis) return false;
  const r = await pool.query<{ gilt: boolean }>(
    `SELECT mieter_sitzung_gilt($1::uuid, to_timestamp($2::double precision / 1000)) AS gilt`,
    [s.mietverhaeltnis, s.ausgestellt ?? 0],
  );
  return r.rows[0]?.gilt === true;
}

export async function mieterSitzung(): Promise<(Sitzung & { mietverhaeltnis: string }) | null> {
  const s = await angemeldeteSitzung();
  if (!s || s.rolle !== "mieter" || !s.mietverhaeltnis) return null;
  return (await sitzungGilt(s)) ? { ...s, mietverhaeltnis: s.mietverhaeltnis } : null;
}

export interface Hausinfo {
  titel: string;
  titel_en: string | null;
  text: string;
  text_en: string | null;
}

/** Der verschlüsselte Inhalt einer Hausinfo, in beiden Sprachen. */
export function leseHausinhalt(inhalt: Buffer): { de: string; en: string | null } {
  const j = JSON.parse(entschluessele(inhalt)) as { de?: string; en?: string | null };
  return { de: j.de ?? "", en: j.en || null };
}

export async function hausinfosFuer(mv: string): Promise<Hausinfo[]> {
  const r = await pool.query<{ titel: string; titel_en: string | null; inhalt: Buffer }>(
    `SELECT titel, titel_en, inhalt FROM mieter_hausinfos($1)`,
    [mv],
  );
  return r.rows.flatMap((z) => {
    try {
      const t = leseHausinhalt(z.inhalt);
      return [{ titel: z.titel, titel_en: z.titel_en, text: t.de, text_en: t.en }];
    } catch (e) {
      // Schlüssel gewechselt: Der eine Eintrag fehlt, die Seite steht.
      console.error("[hausinfo] nicht lesbar:", (e as Error).message);
      return [];
    }
  });
}
