import { createHash, randomInt } from "node:crypto";
import type { PoolClient } from "pg";
import { one, pool, query, tx } from "./db";
import { heuteIso, zeitpunkt } from "./formate";
import { entschluessele, verschluessele } from "./fints/geheimnis";
import { neuerCode, normalisiereCode } from "./mieterzugang";
import { zimmernummer } from "./vertragsdaten";
import { VERMIETER } from "./dokumente/vertrag.js";
import { speichere } from "./dokumente";
import { sendeSystemmail } from "./versand";
import type { Sprache } from "./mietertexte";
import {
  erstzahlung, FRIST_STUNDEN, girocode, KAUTION_RATEN, monatsname, plusTage, pruefeZahlungen,
  widerrufBis, zahlbarBis, type Eingang, type Erstzahlung,
} from "./buchungsregeln";
import {
  geld, langerTag, mailAngebot, mailBezahlt, mailEinzug, mailErinnerung, mailUnterschrieben,
  mailWarteliste, mailWiderruf, mailZimmerFrei, type MailDaten, type ZahlDaten,
} from "./buchungstexte";

/**
 * Warteliste und Online-Buchung für Zimmer (db/051).
 *
 * Der Weg: Warteliste → Angebot der Verwaltung → Vertrag und Unterschrift
 * über den persönlichen Link → Geldeingang → Mieterbereich am Einzugstag.
 *
 * Nur Zimmer, deren Vertrag das Portal erzeugen kann: Die Vertragsvorlage
 * (lib/dokumente/vertrag.js) gilt für möblierte WG-Zimmer in der Westanlage 9
 * und nennt dieses Haus im Wortlaut.
 */
export const VERTRAGSHAUS = "Westanlage 9";

const hashe = (c: string) => createHash("sha256").update(normalisiereCode(c) ?? "").digest("hex");
const basis = () => `https://${process.env.DOMAIN ?? "stig-immobilien.de"}`;
const code = () => {
  const c = neuerCode();
  return { klar: c, hash: hashe(c), geheim: verschluessele(c) };
};

/** Verständlicher Fehler für die Oberfläche. `grund` ist das Kennwort für buchungstexte. */
export class Buchungsfehler extends Error {
  constructor(readonly grund: string, satz?: string) {
    super(satz ?? grund);
    this.name = "Buchungsfehler";
  }
}

export interface Buchung {
  id: string;
  status: "angeboten" | "unterschrieben" | "bezahlt" | "eingezogen" | "abgelaufen" | "storniert" | "widerrufen";
  code: Buffer;
  referenz: string;
  name: string;
  email: string;
  telefon: string | null;
  sprache: Sprache;
  beginn: string;
  kaltmiete: string;
  nebenkosten: string;
  kaution: string;
  verzicht_monate: number;
  besichtigt: boolean;
  ausweis_gesehen: string | null;
  frist: string;
  frist_vorbei: boolean;
  angeboten_von: string | null;
  angelegt_am: string;
  voller_name: string | null;
  geburtsdatum: string | null;
  geburtsort: string | null;
  anschrift: string | null;
  daten_am: string | null;
  unterschrieben_am: string | null;
  unterschrift: Buffer | null;
  frueher_beginn: boolean;
  zahlbar_bis: string | null;
  mietverhaeltnis_id: string | null;
  bezahlt_am: string | null;
  bezahlt_wie: string | null;
  erinnert_am: string | null;
  gemahnt_am: string | null;
  beendet_am: string | null;
  einheit_id: string;
  zimmer: string;
  wg: string | null;
  haus: string;
}

const iso = (s: string) => `to_char(${s} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`;
const AUSWAHL = `
  SELECT b.id, b.status, b.code, b.referenz, b.name, b.email, b.telefon, b.sprache, b.beginn::text,
         b.kaltmiete::text, b.nebenkosten::text, b.kaution::text, b.verzicht_monate, b.besichtigt,
         b.ausweis_gesehen::text, ${iso("b.frist")} AS frist, (b.frist <= now()) AS frist_vorbei,
         b.angeboten_von, ${iso("b.angelegt_am")} AS angelegt_am,
         b.voller_name, b.geburtsdatum::text, b.geburtsort, b.anschrift, ${iso("b.daten_am")} AS daten_am,
         ${iso("b.unterschrieben_am")} AS unterschrieben_am, b.unterschrift, b.frueher_beginn,
         b.zahlbar_bis::text, b.mietverhaeltnis_id, ${iso("b.bezahlt_am")} AS bezahlt_am, b.bezahlt_wie,
         ${iso("b.erinnert_am")} AS erinnert_am, ${iso("b.gemahnt_am")} AS gemahnt_am,
         ${iso("b.beendet_am")} AS beendet_am,
         b.einheit_id, e.bezeichnung AS zimmer, eltern.bezeichnung AS wg, o.name AS haus
    FROM zimmerbuchung b
    JOIN einheit e ON e.id = b.einheit_id
    JOIN objekt o ON o.id = e.objekt_id
    LEFT JOIN einheit eltern ON eltern.id = e.eltern_id`;

export async function buchung(id: string): Promise<Buchung | null> {
  return one<Buchung>(`${AUSWAHL} WHERE b.id = $1`, [id]);
}

/** Öffnet einen persönlichen Link. Alles Weitere danach unter mitMandant(). */
export async function findeBuchung(roh: string): Promise<{ mandant: string; id: string } | null> {
  if (!normalisiereCode(roh)) return null;
  const r = await pool.query<{ mandant_id: string; id: string }>(
    `SELECT mandant_id, id FROM zimmerbuchung_finden($1)`, [hashe(roh)]);
  return r.rows[0] ? { mandant: r.rows[0].mandant_id, id: r.rows[0].id } : null;
}

export async function findeWarteliste(roh: string): Promise<{ mandant: string; id: string } | null> {
  if (!normalisiereCode(roh)) return null;
  const r = await pool.query<{ mandant_id: string; id: string }>(
    `SELECT mandant_id, id FROM warteliste_finden($1)`, [hashe(roh)]);
  return r.rows[0] ? { mandant: r.rows[0].mandant_id, id: r.rows[0].id } : null;
}

const linkZu = (b: Pick<Buchung, "code">) => `${basis()}/buchen/${entschluessele(b.code)}`;
const vorname = (n: string) => n.trim().split(/\s+/)[0];
const gesamt = (b: Pick<Buchung, "kaltmiete" | "nebenkosten">) =>
  Math.round((Number(b.kaltmiete) + Number(b.nebenkosten)) * 100) / 100;
const maildaten = (b: Buchung): MailDaten => ({
  vorname: vorname(b.voller_name ?? b.name), zimmer: b.zimmer, wg: b.wg, haus: b.haus,
  link: linkZu(b), beginn: b.beginn,
});

export function zahldaten(b: Buchung, bis: string): ZahlDaten & { qr: string; soll: Erstzahlung } {
  const soll = erstzahlung(b);
  const zweck = `${b.referenz} Miete ${monatsname(soll.monat)} und Kaution`;
  return {
    soll, summe: soll.summe, miete: soll.miete, rate: soll.rate, bis,
    empfaenger: VERMIETER.firma, iban: VERMIETER.iban, zweck,
    qr: girocode({ name: VERMIETER.firma, iban: VERMIETER.iban, bic: VERMIETER.bic, betrag: soll.summe, zweck }),
  };
}

/** Nachricht an die Verwaltung. Scheitert sie, läuft die Buchung trotzdem weiter. */
async function anVerwaltung(betreff: string, text: string[], anhang?: { name: string; inhalt: Uint8Array }[]) {
  const an = process.env.LAGEBERICHT_AN ?? process.env.BERICHT_AN;
  if (!an) return;
  const r = await sendeSystemmail({ an, betreff, text: [...text, "", `${basis()}/buchungen`].join("\n"), anhang })
    .catch((e) => ({ ok: false, fehler: String(e) }));
  if (!r.ok) console.error("[buchung] Nachricht an die Verwaltung:", r.fehler);
}

async function anGast(b: Buchung, m: { betreff: string; text: string }, anhang?: { name: string; inhalt: Uint8Array }[]) {
  const r = await sendeSystemmail({ an: b.email, ...m, anhang }).catch((e) => ({ ok: false, fehler: String(e) }));
  if (!r.ok) {
    console.error("[buchung] Mail an den Interessenten:", r.fehler);
    await anVerwaltung(`E-Mail an ${b.name} kam nicht raus`, [
      `Die Nachricht „${m.betreff}“ an ${b.email} ließ sich nicht verschicken.`,
      `Persönlicher Link: ${linkZu(b)}`,
    ]);
  }
  return r.ok;
}

// ---------------------------------------------------------------------------
// Angebot
// ---------------------------------------------------------------------------

/**
 * Steht ein Mietverhältnis im Weg? Auch eines ohne Enddatum zählt: Wer
 * gekündigt hat, aber keinen Termin, wohnt noch dort.
 */
const IM_WEG = `
  SELECT mv.id, k.anzeigename AS mieter, mv.ende::text
    FROM mietverhaeltnis mv JOIN kontakt k ON k.id = mv.kontakt_id
   WHERE mv.einheit_id IN (SELECT e.id FROM einheit e WHERE e.id = $1
                           UNION SELECT e.eltern_id FROM einheit e WHERE e.id = $1)
     AND mv.status <> 'beendet' AND (mv.ende IS NULL OR mv.ende >= $2::date)
   LIMIT 1`;

export interface Angebot {
  einheit_id: string;
  name: string;
  email: string;
  telefon: string | null;
  sprache: Sprache;
  beginn: string;
  kaltmiete: number;
  nebenkosten: number;
  kaution: number;
  verzicht_monate: number;
  besichtigt: boolean;
  stunden: number;
  wer: string;
}

export async function biete(a: Angebot): Promise<{ id: string; link: string; gesendet: boolean }> {
  const e = await one<{ bezeichnung: string; haus: string; gepflegt: boolean }>(
    `SELECT e.bezeichnung, o.name AS haus,
            (e.belegung_gepflegt OR e.vermarktung = 'im_bau' OR EXISTS (
               SELECT 1 FROM mietverhaeltnis m WHERE m.einheit_id = e.id AND m.ende IS NOT NULL)) AS gepflegt
       FROM einheit e JOIN objekt o ON o.id = e.objekt_id WHERE e.id = $1`,
    [a.einheit_id],
  );
  if (!e) throw new Buchungsfehler("einheit", "Dieses Zimmer gibt es nicht.");
  if (e.haus !== VERTRAGSHAUS || !zimmernummer(e.bezeichnung)) {
    throw new Buchungsfehler("einheit", "Online buchen geht nur für WG-Zimmer in der Westanlage 9. Für andere Einheiten fehlt die Vertragsvorlage.");
  }
  if (a.beginn < heuteIso()) throw new Buchungsfehler("beginn", "Der Einzug liegt in der Vergangenheit.");
  const weg = await one<{ mieter: string; ende: string | null }>(IM_WEG, [a.einheit_id, a.beginn]);
  if (weg) {
    throw new Buchungsfehler(
      "belegt",
      weg.ende
        ? `${weg.mieter} wohnt dort bis ${zeitTag(weg.ende)}. Der Einzug muss danach liegen.`
        : `Bei ${weg.mieter} ist kein Auszug eingetragen. Trag erst das Mietende ein, dann lässt sich das Zimmer anbieten.`,
    );
  }

  // Dieselbe Beweislast wie auf der Website: Fehlt jeder Eintrag, ist das
  // Zimmer nicht frei, sondern unbekannt (zum Beispiel Zimmer 2 der 9er-WG,
  // das zum Mietverhältnis von Zimmer 1 gehört).
  if (!e.gepflegt) throw new Buchungsfehler("einheit", "Für dieses Zimmer ist keine Belegung eingetragen. Ohne Eintrag gilt es als vermietet.");

  const c = code();
  let zeile: { id: string } | null;
  try {
    zeile = await tx(async (t) => {
      await t.query(
        `UPDATE zimmerbuchung SET status = 'abgelaufen', beendet_am = now()
          WHERE einheit_id = $1 AND status = 'angeboten' AND frist <= now()`, [a.einheit_id]);
      const r = await t.query<{ id: string }>(
        `INSERT INTO zimmerbuchung (einheit_id, code_hash, code, referenz, name, email, telefon, sprache, beginn,
                                    kaltmiete, nebenkosten, kaution, verzicht_monate, besichtigt, frist, angeboten_von)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14, now() + make_interval(hours => $15::int), $16)
         RETURNING id`,
        [a.einheit_id, c.hash, c.geheim, neueReferenz(), a.name, a.email, a.telefon, a.sprache, a.beginn, a.kaltmiete,
         a.nebenkosten, a.kaution, a.verzicht_monate, a.besichtigt, a.stunden || FRIST_STUNDEN, a.wer],
      );
      return r.rows[0] ?? null;
    });
  } catch (x) {
    if ((x as { constraint?: string }).constraint === "zimmerbuchung_einmal_idx") {
      throw new Buchungsfehler("belegt", "Für dieses Zimmer läuft schon eine Buchung.");
    }
    throw x;
  }
  const b = (await buchung(zeile!.id))!;
  const gesendet = await anGast(b, mailAngebot({ ...maildaten(b), frist: b.frist, miete: gesamt(b) }, b.sprache));
  return { id: b.id, link: linkZu(b), gesendet };
}

/** W9-7KQ2M: kurz, ohne verwechselbare Zeichen, in jedem Verwendungszweck erlaubt. */
function neueReferenz(): string {
  const z = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
  let r = "";
  for (let i = 0; i < 5; i++) r += z[randomInt(z.length)];
  return `W9-${r}`;
}

const zeitTag = (d: string) => langerTag(d);

// ---------------------------------------------------------------------------
// Vertrag und Unterschrift
// ---------------------------------------------------------------------------

export interface Personendaten {
  voller_name: string;
  geburtsdatum: string;
  geburtsort: string;
  anschrift: string;
  telefon: string;
}

function offen(b: Buchung | null): asserts b is Buchung {
  if (!b || b.status !== "angeboten" || b.frist_vorbei) throw new Buchungsfehler("abgelaufen");
}

export async function speichereDaten(id: string, p: Personendaten): Promise<void> {
  offen(await buchung(id));
  await query(
    `UPDATE zimmerbuchung SET voller_name = $2, geburtsdatum = $3, geburtsort = $4, anschrift = $5, telefon = $6,
            daten_am = now() WHERE id = $1 AND status = 'angeboten'`,
    [id, p.voller_name, p.geburtsdatum, p.geburtsort, p.anschrift, p.telefon],
  );
}

/** Der Vertrag zu dieser Buchung: vor der Unterschrift zum Lesen, danach unterschrieben. */
export async function vertragspdf(b: Buchung): Promise<{ pdf: Uint8Array; dateiname: string }> {
  if (!b.voller_name || !b.daten_am) throw new Buchungsfehler("daten");
  const { mietvertrag, vertragDateiname } = await import("./dokumente/vertrag.js");
  const tagUnterschrift = heuteIso(new Date(b.unterschrieben_am ?? b.daten_am));
  const soll = erstzahlung(b);
  const mv = {
    email: b.email,
    person: {
      vollerName: b.voller_name, anschriftVorher: b.anschrift, mobil: b.telefon,
      geburtsdatum: b.geburtsdatum, geburtsort: b.geburtsort,
    },
    einheit: { zimmer: zimmernummer(b.zimmer), wohnung: b.wg, meldeZusatz: null, moebliert: true },
    vertrag: {
      beginn: b.beginn, ende: null, datum: heuteIso(new Date(b.daten_am)), befristet: false,
      kuendigungsverzichtMonate: b.verzicht_monate,
    },
    miete: { gesamt: gesamt(b), kalt: Number(b.kaltmiete), nebenkosten: Number(b.nebenkosten), moeblierung: null },
    kaution: { betrag: Number(b.kaution), raten: KAUTION_RATEN },
  };
  const am = b.unterschrieben_am ? zeitpunkt(b.unterschrieben_am) + " Uhr" : null;
  const pdf = await mietvertrag(mv, {
    zahlbarBis: b.zahlbar_bis ?? zahlbarBis(b.beginn, tagUnterschrift),
    ersteMiete: soll.miete, rate: soll.rate, referenz: b.referenz, besichtigt: b.besichtigt,
    freigabe: { am: zeitpunkt(b.angelegt_am) + " Uhr" },
    unterschrift: am && b.unterschrift
      ? {
          png: b.unterschrift, am,
          protokoll: [
            `Unterschriftsprotokoll: Unterschrieben am ${am} über den persönlichen Link, der an ${b.email} geschickt wurde. ` +
              "Der Mieter hat seine Angaben selbst eingetragen, den Vertrag geöffnet und bestätigt, dass er Vertrag und " +
              "Widerrufsbelehrung gelesen hat und einverstanden ist." +
              (b.frueher_beginn
                ? " Er hat ausdrücklich verlangt, dass das Mietverhältnis vor Ablauf der Widerrufsfrist beginnt."
                : ""),
          ],
        }
      : null,
  });
  return { pdf, dateiname: vertragDateiname(mv) };
}

/** Muss jemand ausdrücklich zustimmen, vor Ablauf der Widerrufsfrist einzuziehen? */
export const brauchtFruehenBeginn = (b: Pick<Buchung, "beginn">, heute = heuteIso()) => b.beginn <= widerrufBis(heute);

/**
 * Unterschreiben. `stand` ist der Zeitpunkt der Angaben, mit denen der
 * Vertrag gelesen wurde: Haben sie sich in einem zweiten Fenster geändert,
 * wird nicht ein anderer Vertrag unterschrieben als der gelesene.
 */
export async function unterschreibe(id: string, e: { stand: string; png: Buffer; frueher: boolean }): Promise<void> {
  const vorher = await buchung(id);
  offen(vorher);
  if (!vorher.daten_am) throw new Buchungsfehler("daten");
  if (vorher.daten_am !== e.stand) throw new Buchungsfehler("geaendert");
  if (brauchtFruehenBeginn(vorher) && !e.frueher) throw new Buchungsfehler("haken");

  const jetzt = new Date();
  const heute = heuteIso(jetzt);
  const unterschrieben: Buchung = {
    ...vorher, status: "unterschrieben", unterschrieben_am: jetzt.toISOString(), unterschrift: e.png,
    frueher_beginn: e.frueher, zahlbar_bis: zahlbarBis(vorher.beginn, heute),
  };
  // Erst das Dokument, dann die Datenbank: Ohne Vertrag keine Buchung.
  const v = await vertragspdf(unterschrieben);

  const mv = await tx(async (c) => {
    const r = await c.query(
      `SELECT 1 FROM zimmerbuchung WHERE id = $1 AND status = 'angeboten' AND frist > now()
          AND ${iso("daten_am")} = $2 FOR UPDATE`, [id, e.stand]);
    if (!r.rowCount) throw new Buchungsfehler("abgelaufen");
    const weg = await c.query(IM_WEG, [vorher.einheit_id, vorher.beginn]);
    if (weg.rowCount) throw new Buchungsfehler("belegt");
    const neu = await legeMietverhaeltnisAn(c, unterschrieben, heute);
    await c.query(
      `UPDATE zimmerbuchung SET status = 'unterschrieben', unterschrieben_am = $2, unterschrift = $3, vertrag_hash = $4,
              frueher_beginn = $5, zahlbar_bis = $6, mietverhaeltnis_id = $7 WHERE id = $1`,
      [id, unterschrieben.unterschrieben_am, e.png, createHash("sha256").update(v.pdf).digest("hex"), e.frueher,
       unterschrieben.zahlbar_bis, neu]);
    await c.query(`DELETE FROM warteliste WHERE email = $1`, [vorher.email]);
    return neu;
  });

  await speichere({
    bezug: { mietverhaeltnis_id: mv }, art: "mietvertrag",
    bezeichnung: `Mietvertrag ${vorher.voller_name} ab ${langerTag(vorher.beginn)}`, mieterSichtbar: true,
    dateiname: v.dateiname, inhalt: v.pdf, mime: "application/pdf", endung: ".pdf",
  }).catch((x) => console.error("[buchung] Vertrag nicht abgelegt:", x));

  const b = (await buchung(id))!;
  const anhang = [{ name: v.dateiname, inhalt: v.pdf }];
  const z = zahldaten(b, b.zahlbar_bis!);
  await anGast(b, mailUnterschrieben(maildaten(b), z, widerrufBis(heute), b.sprache), anhang);
  await anVerwaltung(`Unterschrieben: ${b.voller_name}, ${b.zimmer}`, [
    `${b.voller_name} hat den Mietvertrag für ${b.zimmer}${b.wg ? ` (${b.wg})` : ""} unterschrieben. Einzug ${langerTag(b.beginn)}.`,
    `Zahlung bis ${langerTag(b.zahlbar_bis!)}: ${geld(z.summe)} mit dem Verwendungszweck ${b.referenz}. Den Eingang prüft das Portal zweimal am Tag.`,
    `Widerruf möglich bis ${langerTag(widerrufBis(heute))}.`,
  ], anhang);
}

/** Kontakt, Adresse, Telefon, Zahlerkennung, Mietverhältnis und Zugang in einem Zug. */
async function legeMietverhaeltnisAn(c: PoolClient, b: Buchung, heute: string): Promise<string> {
  const bekannt = (await c.query<{ id: string; mieter: boolean }>(
    `SELECT k.id, EXISTS (SELECT 1 FROM mietverhaeltnis m WHERE m.kontakt_id = k.id) AS mieter
       FROM kontakt_email ke JOIN kontakt k ON k.id = ke.kontakt_id WHERE lower(ke.email) = $1`, [b.email])).rows[0];
  let kontakt = bekannt?.id;
  if (kontakt) {
    // Hatte die Person schon ein Mietverhältnis, bleiben ihre Angaben stehen.
    await c.query(
      bekannt.mieter
        ? `UPDATE kontakt SET geburtsdatum = COALESCE(geburtsdatum, $3), geburtsort = COALESCE(geburtsort, $4),
                  anzeigename = COALESCE(anzeigename, $2) WHERE id = $1`
        : `UPDATE kontakt SET anzeigename = $2, rolle = 'mieter', geburtsdatum = $3, geburtsort = $4 WHERE id = $1`,
      [kontakt, b.voller_name, b.geburtsdatum, b.geburtsort]);
  } else {
    kontakt = (await c.query<{ id: string }>(
      `INSERT INTO kontakt (anzeigename, rolle, rufname, geburtsdatum, geburtsort)
       VALUES ($1,'mieter',$2,$3,$4) RETURNING id`,
      [b.voller_name, vorname(b.voller_name!), b.geburtsdatum, b.geburtsort])).rows[0].id;
    await c.query(`INSERT INTO kontakt_email (kontakt_id, email, ist_primaer) VALUES ($1,$2,true)`, [kontakt, b.email]);
  }
  if (b.telefon) {
    await c.query(
      `INSERT INTO kontakt_telefon (kontakt_id, nummer_e164)
       SELECT $1, $2 WHERE NOT EXISTS (SELECT 1 FROM kontakt_telefon WHERE nummer_e164 = $2)
       ON CONFLICT DO NOTHING`, [kontakt, b.telefon]);
  }
  // Zahlen die Eltern, steht im Auszug ein fremder Name, aber die Referenz.
  await c.query(
    `INSERT INTO zahlerkennung (kontakt_id, muster, feld, notizen)
     VALUES ($1,$2,'verwendungszweck','Online-Buchung') ON CONFLICT (kontakt_id, muster) DO NOTHING`,
    [kontakt, b.referenz]);

  const mv = (await c.query<{ id: string }>(
    `INSERT INTO mietverhaeltnis
       (einheit_id, kontakt_id, beginn, kaltmiete, nebenkosten, gesamtmiete, kaution, kaution_raten, moebliert,
        vertrag_datum, anschrift_vorher, melde_zusatz, kuendigungsverzicht_monate, status, notizen)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,true,$9,$10,$11,$12,'vertrag_versendet',$13)
     ON CONFLICT (einheit_id, kontakt_id, beginn) DO UPDATE
        SET ende = NULL, abrechnung_ab = NULL, status = 'vertrag_versendet', kaltmiete = EXCLUDED.kaltmiete,
            nebenkosten = EXCLUDED.nebenkosten, gesamtmiete = EXCLUDED.gesamtmiete, kaution = EXCLUDED.kaution,
            kaution_raten = EXCLUDED.kaution_raten, vertrag_datum = EXCLUDED.vertrag_datum,
            anschrift_vorher = EXCLUDED.anschrift_vorher, kuendigungsverzicht_monate = EXCLUDED.kuendigungsverzicht_monate,
            notizen = EXCLUDED.notizen
      WHERE mietverhaeltnis.status = 'beendet'
     RETURNING id`,
    [b.einheit_id, kontakt, b.beginn, b.kaltmiete, b.nebenkosten, gesamt(b), b.kaution, KAUTION_RATEN, heute, b.anschrift,
     [b.wg, b.zimmer].filter(Boolean).join(", "), b.verzicht_monate, `Online gebucht, Referenz ${b.referenz}`])).rows[0];
  if (!mv) throw new Buchungsfehler("belegt");

  // Die Adresse ist nachgewiesen: Der Link zur Unterschrift ging nur dorthin.
  // Hinein kommt man damit erst, wenn mieter_mv_offen es erlaubt.
  await c.query(
    `INSERT INTO mieter_login AS ml (mietverhaeltnis_id, email) VALUES ($1,$2)
     ON CONFLICT ON CONSTRAINT mieter_login_email_key DO UPDATE SET mietverhaeltnis_id = EXCLUDED.mietverhaeltnis_id
      WHERE NOT mieter_mv_offen(ml.mietverhaeltnis_id)`, [mv.id, b.email]);
  return mv.id;
}

// ---------------------------------------------------------------------------
// Geld
// ---------------------------------------------------------------------------

async function eingaengeSeit(tag: string): Promise<Eingang[]> {
  return query<Eingang>(
    `SELECT id, betrag::text, absender, verwendungszweck FROM buchung
      WHERE betrag > 0 AND buchungstag >= $1::date ORDER BY buchungstag`, [tag]);
}

const bildZu = (b: Buchung, e: Eingang[]) =>
  pruefeZahlungen({ referenz: b.referenz, name: b.voller_name ?? b.name, soll: erstzahlung(b), kaution: b.kaution }, e);

/**
 * Kautionen mit Referenz als Kaution einordnen, bevor der Kontoabgleich sie
 * für eine Miete hält. Läuft deshalb im Kontoabruf vor der Zuordnung.
 */
export async function ordneKautionenEin(): Promise<number> {
  const r = await query<{ id: string }>(
    `UPDATE buchung bu SET einnahme_art = 'kaution', einnahme_vermerk = 'Online-Buchung ' || z.referenz
       FROM zimmerbuchung z
      WHERE z.unterschrieben_am IS NOT NULL AND bu.betrag > 0 AND bu.einnahme_art IS NULL
        AND regexp_replace(upper(coalesce(bu.verwendungszweck,'')), '[^A-Z0-9]', '', 'g')
            LIKE '%' || replace(z.referenz, '-', '') || '%'
        AND bu.verwendungszweck ~* 'kaution|deposit' AND bu.verwendungszweck !~* 'miete|rent'
        AND NOT EXISTS (SELECT 1 FROM zuordnung x WHERE x.buchung_id = bu.id)
      RETURNING bu.id`);
  return r.length;
}

/** Zahlung ist da: Mietverhältnis aktiv. Der Zugang öffnet dann am Einzugstag. */
async function setzeBezahlt(b: Buchung, wie: string): Promise<boolean> {
  const ok = await tx(async (c) => {
    const r = await c.query(
      `UPDATE zimmerbuchung SET status = 'bezahlt', bezahlt_am = now(), bezahlt_wie = $2
        WHERE id = $1 AND status = 'unterschrieben'`, [b.id, wie]);
    if (!r.rowCount) return false;
    await c.query(`UPDATE mietverhaeltnis SET status = 'aktiv', geaendert_am = now()
                    WHERE id = $1 AND status = 'vertrag_versendet'`, [b.mietverhaeltnis_id]);
    return true;
  });
  if (!ok) return false;
  if (b.beginn > heuteIso()) await anGast(b, mailBezahlt(maildaten(b), b.sprache));
  return true;
}

export async function bestaetigeZahlung(id: string, wer: string): Promise<void> {
  const b = await buchung(id);
  if (!b || b.status !== "unterschrieben") throw new Buchungsfehler("status", "Diese Buchung wartet nicht auf eine Zahlung.");
  await setzeBezahlt(b, `von Hand bestätigt: ${wer}`);
  // Ist der Einzugstag schon da, soll niemand bis zum nächsten Lauf warten.
  const n = (await buchung(id))!;
  if (n.beginn <= heuteIso()) await begruesse(n);
}

async function begruesse(b: Buchung): Promise<void> {
  const r = await one(
    `UPDATE zimmerbuchung SET status = 'eingezogen', begruesst_am = now() WHERE id = $1 AND status = 'bezahlt' RETURNING id`,
    [b.id]);
  if (r) await anGast(b, mailEinzug({ ...maildaten(b), anmelden: `${basis()}/mieter/anmelden`, email: b.email }, b.sprache));
}

// ---------------------------------------------------------------------------
// Ende: Widerruf, Aufheben
// ---------------------------------------------------------------------------

/**
 * Nimmt das noch nicht begonnene Mietverhältnis aus dem Weg. Gelöscht wird
 * nichts: Es bleibt als beendet stehen. Der Abrechnungsbeginn hinter dem Ende
 * verhindert, dass für den einen Tag eine Miete gestellt wird.
 */
const RAEUME = `
  UPDATE mietverhaeltnis SET status = 'beendet', ende = beginn, abrechnung_ab = beginn + 40, geaendert_am = now(),
         notizen = concat_ws(E'\\n', notizen, $2::text)
   WHERE id = $1 AND beginn > current_date AND status IN ('vertrag_versendet','aktiv') RETURNING id`;

export const darfWiderrufen = (b: Pick<Buchung, "status" | "unterschrieben_am">, heute = heuteIso()) =>
  ["unterschrieben", "bezahlt", "eingezogen"].includes(b.status) &&
  b.unterschrieben_am !== null && heute <= widerrufBis(heuteIso(new Date(b.unterschrieben_am)));

export async function widerrufe(id: string): Promise<void> {
  const b = await buchung(id);
  if (!b || !darfWiderrufen(b)) throw new Buchungsfehler("nicht");
  const geraeumt = await tx(async (c) => {
    const r = await c.query(
      `UPDATE zimmerbuchung SET status = 'widerrufen', beendet_am = now(), beendet_wie = 'Widerruf durch den Mieter'
        WHERE id = $1 AND status IN ('unterschrieben','bezahlt','eingezogen')`, [id]);
    if (!r.rowCount) throw new Buchungsfehler("nicht");
    return ((await c.query(RAEUME, [b.mietverhaeltnis_id, `Widerrufen am ${langerTag(heuteIso())}`])).rowCount ?? 0) > 0;
  });
  const am = zeitpunkt(new Date()) + " Uhr";
  const gezahlt = bildZu(b, await eingaengeSeit(heuteIso(new Date(b.unterschrieben_am!)))).sicher;
  await anGast(b, mailWiderruf({ ...maildaten(b), name: b.voller_name!, am }, b.sprache));
  await anVerwaltung(`Widerruf: ${b.voller_name}, ${b.zimmer}`, [
    `${b.voller_name} hat den Mietvertrag für ${b.zimmer} am ${am} widerrufen. Die Eingangsbestätigung ist verschickt.`,
    gezahlt > 0 ? `Eingegangen sind ${geld(gezahlt)}. Bitte innerhalb von 14 Tagen zurücküberweisen.` : "Es ist noch keine Zahlung mit der Referenz eingegangen.",
    geraeumt ? "Das Zimmer ist wieder frei." : "Das Mietverhältnis hat schon begonnen und steht noch im Portal. Bitte Auszug klären und das Ende eintragen.",
  ]);
}

/** Angebot zurückziehen oder eine Buchung einvernehmlich aufheben. */
export async function storniere(id: string, wer: string): Promise<void> {
  const b = await buchung(id);
  if (!b || !["angeboten", "unterschrieben", "bezahlt"].includes(b.status)) {
    throw new Buchungsfehler("status", "Diese Buchung lässt sich nicht mehr aufheben.");
  }
  await tx(async (c) => {
    if (b.mietverhaeltnis_id) {
      const r = await c.query(RAEUME, [b.mietverhaeltnis_id, `Buchung aufgehoben am ${langerTag(heuteIso())}`]);
      if (!r.rowCount) throw new Buchungsfehler("status", "Das Mietverhältnis hat schon begonnen. Bitte dort das Ende eintragen.");
    }
    await c.query(
      `UPDATE zimmerbuchung SET status = 'storniert', beendet_am = now(), beendet_wie = $2 WHERE id = $1`,
      [id, `aufgehoben: ${wer}`]);
  });
}

export async function ausweisGesehen(id: string, ja: boolean): Promise<void> {
  await query(`UPDATE zimmerbuchung SET ausweis_gesehen = CASE WHEN $2 THEN current_date END WHERE id = $1`, [id, ja]);
}

/** Verlängert die Reservierung und schickt das Angebot noch einmal, mit demselben Link. */
export async function schickeNochmal(id: string, stunden = FRIST_STUNDEN): Promise<boolean> {
  const b = await buchung(id);
  if (!b || !["angeboten", "abgelaufen"].includes(b.status)) throw new Buchungsfehler("status", "Dieses Angebot ist schon angenommen oder aufgehoben.");
  if (await one(IM_WEG, [b.einheit_id, b.beginn])) throw new Buchungsfehler("belegt", "Das Zimmer ist inzwischen vergeben.");
  try {
    await query(
      `UPDATE zimmerbuchung SET status = 'angeboten', beendet_am = NULL, frist = now() + make_interval(hours => $2::int) WHERE id = $1`,
      [id, stunden]);
  } catch (x) {
    if ((x as { constraint?: string }).constraint === "zimmerbuchung_einmal_idx") {
      throw new Buchungsfehler("belegt", "Für dieses Zimmer läuft schon eine andere Buchung.");
    }
    throw x;
  }
  const n = (await buchung(id))!;
  return anGast(n, mailAngebot({ ...maildaten(n), frist: n.frist, miete: gesamt(n) }, n.sprache));
}

// ---------------------------------------------------------------------------
// Der Lauf: zweimal am Tag nach dem Kontoabruf
// ---------------------------------------------------------------------------

export async function laufBuchungen(heute = heuteIso()) {
  const e = { bezahlt: 0, begruesst: 0, erinnert: 0, abgelaufen: 0, geloescht: 0, hinweise: [] as string[] };
  await ordneKautionenEin();

  e.abgelaufen = (await query(
    `UPDATE zimmerbuchung SET status = 'abgelaufen', beendet_am = now()
      WHERE status = 'angeboten' AND frist <= now() RETURNING id`)).length;

  const offene = await query<Buchung>(`${AUSWAHL} WHERE b.status = 'unterschrieben' ORDER BY b.beginn`);
  const ab = offene.map((b) => heuteIso(new Date(b.unterschrieben_am!))).sort()[0];
  const eingaenge = ab ? await eingaengeSeit(ab) : [];
  for (const b of offene) {
    const bild = bildZu(b, eingaenge);
    if (bild.bezahlt) {
      if (await setzeBezahlt(b, `Kontoabgleich: ${geld(bild.sicher)}`)) {
        e.bezahlt++;
        await anVerwaltung(`Bezahlt: ${b.voller_name}, ${b.zimmer}`, [
          `${geld(bild.sicher)} mit der Referenz ${b.referenz} sind da. Der Mieterbereich öffnet am ${langerTag(b.beginn)} von selbst.`,
        ]);
      }
      continue;
    }
    const fehlt = Math.round((erstzahlung(b).summe - bild.sicher) * 100) / 100;
    if (bild.vermutet.length) {
      e.hinweise.push(`${b.voller_name}, ${b.zimmer}: Eine Zahlung passt nach Name und Betrag, nennt aber die Referenz ${b.referenz} nicht. Bitte unter Buchungen bestätigen.`);
    }
    // Zwei Tage vor dem Zahlungsziel erinnern, danach einmal nachhaken. Passt
    // schon eine Zahlung ohne Referenz, bekommt die Person keine Mail.
    const z = zahldaten(b, b.zahlbar_bis!);
    if (!bild.vermutet.length && !b.erinnert_am && heute >= plusTage(b.zahlbar_bis!, -2) && heute <= b.zahlbar_bis!
        && heute > heuteIso(new Date(b.unterschrieben_am!))) {
      await query(`UPDATE zimmerbuchung SET erinnert_am = now() WHERE id = $1`, [b.id]);
      await anGast(b, mailErinnerung(maildaten(b), z, fehlt, b.sprache));
      e.erinnert++;
    } else if (!b.gemahnt_am && heute > b.zahlbar_bis!) {
      await query(`UPDATE zimmerbuchung SET gemahnt_am = now() WHERE id = $1`, [b.id]);
      if (!bild.vermutet.length) {
        await anGast(b, mailErinnerung(maildaten(b), z, fehlt, b.sprache));
        e.erinnert++;
      }
      await anVerwaltung(`Zahlung fehlt: ${b.voller_name}, ${b.zimmer}`, [
        bild.vermutet.length
          ? `Es gibt eine passende Zahlung ohne die Referenz ${b.referenz}. Bitte im Portal bestätigen.`
          : `Zum Zahlungsziel ${langerTag(b.zahlbar_bis!)} fehlen ${geld(fehlt)}. ${vorname(b.voller_name!)} hat eine Erinnerung bekommen.`,
        `Einzug wäre am ${langerTag(b.beginn)}. Ohne Zahlung bleibt der Mieterbereich zu.`,
      ]);
    }
    if (heute >= b.beginn) e.hinweise.push(`${b.voller_name}, ${b.zimmer}: Einzugstag erreicht, Zahlung unvollständig. Der Zugang ist noch zu.`);
  }

  for (const b of await query<Buchung>(`${AUSWAHL} WHERE b.status = 'bezahlt' AND b.beginn <= $1::date`, [heute])) {
    await begruesse(b);
    e.begruesst++;
  }

  // Aufbewahrung: Was nicht zu einem Vertrag wurde, geht nach sechs Monaten.
  e.geloescht =
    (await query(`DELETE FROM warteliste WHERE loeschen_am <= $1::date RETURNING id`, [heute])).length +
    (await query(
      `DELETE FROM zimmerbuchung WHERE unterschrieben_am IS NULL AND status IN ('abgelaufen','storniert')
          AND beendet_am < now() - interval '183 days' RETURNING id`)).length;
  return e;
}

// ---------------------------------------------------------------------------
// Warteliste
// ---------------------------------------------------------------------------

export interface Wartend {
  id: string;
  name: string;
  email: string;
  telefon: string | null;
  wunsch_ab: string | null;
  max_miete: number | null;
  nachricht: string | null;
  sprache: Sprache;
  angelegt_am: string;
  gemeldet_am: string | null;
  loeschen_am: string;
  haus: string;
}
const WARTEND = `
  SELECT w.id, w.name, w.email, w.telefon, w.wunsch_ab::text, w.max_miete, w.nachricht, w.sprache,
         ${iso("w.angelegt_am")} AS angelegt_am, ${iso("w.gemeldet_am")} AS gemeldet_am, w.loeschen_am::text, o.name AS haus
    FROM warteliste w JOIN objekt o ON o.id = w.objekt_id`;

export const warteliste = () => query<Wartend>(`${WARTEND} ORDER BY w.angelegt_am`);
export const wartend = (id: string) => one<Wartend>(`${WARTEND} WHERE w.id = $1`, [id]);
export const loescheWartend = async (id: string) =>
  (await query(`DELETE FROM warteliste WHERE id = $1 RETURNING id`, [id])).length > 0;

/**
 * Trägt jemanden ein oder frischt den Eintrag auf.
 *
 * Höchstens eine Mail am Tag je Adresse und 30 neue Einträge je Stunde: Das
 * Formular steht offen im Netz und soll niemandes Postfach fluten.
 */
export async function trageEin(w: {
  haus: string; name: string; email: string; telefon: string | null; wunsch_ab: string | null;
  max_miete: number | null; nachricht: string | null; sprache: Sprache;
}): Promise<"ok" | "zu_oft" | "haus"> {
  const o = await one<{ id: string; n: string }>(
    `SELECT o.id, (SELECT count(*) FROM warteliste WHERE angelegt_am > now() - interval '1 hour') AS n
       FROM objekt o WHERE o.name = $1`, [w.haus]);
  if (!o) return "haus";
  if (Number(o.n) >= 30) return "zu_oft";
  const c = code();
  const z = await one<{ neu: boolean; mailen: boolean; code: Buffer }>(
    `WITH vorher AS (SELECT mail_am FROM warteliste WHERE objekt_id = $1 AND email = $3)
     INSERT INTO warteliste AS w (objekt_id, name, email, telefon, wunsch_ab, max_miete, nachricht, sprache, code_hash, code, mail_am)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,now())
     ON CONFLICT (mandant_id, objekt_id, email) DO UPDATE
        SET name = EXCLUDED.name, telefon = COALESCE(EXCLUDED.telefon, w.telefon), wunsch_ab = EXCLUDED.wunsch_ab,
            max_miete = EXCLUDED.max_miete, nachricht = EXCLUDED.nachricht, sprache = EXCLUDED.sprache,
            loeschen_am = current_date + 183,
            mail_am = CASE WHEN w.mail_am < now() - interval '1 day' THEN now() ELSE w.mail_am END
     RETURNING (xmax = 0) AS neu, code,
               NOT EXISTS (SELECT 1 FROM vorher WHERE mail_am >= now() - interval '1 day') AS mailen`,
    [o.id, w.name, w.email, w.telefon, w.wunsch_ab, w.max_miete, w.nachricht, w.sprache, c.hash, c.geheim],
  );
  if (z?.mailen) {
    const r = await sendeSystemmail({
      an: w.email,
      ...mailWarteliste({ vorname: vorname(w.name), haus: w.haus, link: `${basis()}/warteliste/${entschluessele(z.code)}` }, w.sprache),
    }).catch((e) => ({ ok: false, fehler: String(e) }));
    if (!r.ok) console.error("[warteliste] Mail:", r.fehler);
  }
  if (z?.neu) {
    await anVerwaltung(`Warteliste: ${w.name}`, [
      `${w.name} sucht ein Zimmer${w.wunsch_ab ? ` ab ${langerTag(w.wunsch_ab)}` : ""}${w.max_miete ? `, bis ${geld(w.max_miete)}` : ""}.`,
      `E-Mail: ${w.email}${w.telefon ? `, Telefon: ${w.telefon}` : ""}`,
      ...(w.nachricht ? ["", w.nachricht] : []),
    ]);
  }
  return "ok";
}

/** Schreibt Ausgewählten auf der Warteliste, dass ein Zimmer zu haben ist. */
export async function meldeZimmer(einheit: string, ids: string[], ab: string | null, miete: number | null): Promise<number> {
  const z = await one<{ zimmer: string; wg: string | null; haus: string }>(
    `SELECT e.bezeichnung AS zimmer, p.bezeichnung AS wg, o.name AS haus FROM einheit e
       JOIN objekt o ON o.id = e.objekt_id LEFT JOIN einheit p ON p.id = e.eltern_id WHERE e.id = $1`, [einheit]);
  if (!z) throw new Buchungsfehler("einheit", "Dieses Zimmer gibt es nicht.");
  let n = 0;
  for (const w of await query<Wartend>(`${WARTEND} WHERE w.id = ANY($1::uuid[])`, [ids.slice(0, 50)])) {
    const wann = ab
      ? `${w.sprache === "en" ? "from" : "ab"} ${langerTag(ab, w.sprache)}`
      : w.sprache === "en" ? "move-in by arrangement" : "Einzug nach Absprache";
    const r = await sendeSystemmail({
      an: w.email,
      ...mailZimmerFrei({ vorname: vorname(w.name), ...z, miete, ab: wann, seite: "https://westanlage9.vercel.app/#wohnungen" }, w.sprache),
    });
    if (!r.ok) throw new Buchungsfehler("versand", `Nach ${n} E-Mails abgebrochen: ${r.fehler}`);
    await query(`UPDATE warteliste SET gemeldet_am = now() WHERE id = $1`, [w.id]);
    n++;
  }
  return n;
}

// ---------------------------------------------------------------------------
// Übersicht für die Verwaltung
// ---------------------------------------------------------------------------

export interface Uebersichtszeile extends Omit<Buchung, "code" | "unterschrift"> {
  link: string;
  miete: number;
  soll: Erstzahlung;
  eingegangen: number;
  vermutet: { betrag: string; absender: string | null; verwendungszweck: string | null }[];
  widerruf_bis: string | null;
}

export async function buchungen(): Promise<Uebersichtszeile[]> {
  const alle = await query<Buchung>(
    `${AUSWAHL}
      WHERE b.status IN ('angeboten','unterschrieben','bezahlt')
         OR COALESCE(b.beendet_am, b.begruesst_am, b.angelegt_am) > now() - interval '60 days'
      ORDER BY array_position(ARRAY['unterschrieben','angeboten','bezahlt','eingezogen'], b.status) NULLS LAST, b.beginn`);
  const ab = alle.filter((b) => b.unterschrieben_am).map((b) => heuteIso(new Date(b.unterschrieben_am!))).sort()[0];
  const eingaenge = ab ? await eingaengeSeit(ab) : [];
  return alle.map(({ code: _c, unterschrift: _u, ...b }) => {
    const voll = { ...b, code: _c, unterschrift: _u };
    const bild = b.unterschrieben_am ? bildZu(voll, eingaenge) : null;
    return {
      ...b, link: linkZu(voll), miete: gesamt(b), soll: erstzahlung(b),
      eingegangen: bild?.sicher ?? 0,
      vermutet: b.status === "unterschrieben"
        ? (bild?.vermutet ?? []).map((v) => ({ betrag: String(v.betrag), absender: v.absender, verwendungszweck: v.verwendungszweck }))
        : [],
      widerruf_bis: b.unterschrieben_am ? widerrufBis(heuteIso(new Date(b.unterschrieben_am))) : null,
    };
  });
}

export interface Zimmer {
  id: string;
  zimmer: string;
  wg: string | null;
  kalt: string | null;
  nebenkosten: string | null;
  /** Frühester Einzug: Tag nach dem eingetragenen Ende, sonst null. */
  frei_ab: string | null;
  /** Wohnt dort jemand ohne eingetragenes Ende? Dann ist das Zimmer nicht anbietbar. */
  mieter: string | null;
  mieter_mv: string | null;
  gekuendigt: boolean;
  reserviert: boolean;
  im_bau: boolean;
}

/** Alle Zimmer, die sich online vermieten lassen, mit dem, was im Weg steht. */
export async function zimmerliste(): Promise<Zimmer[]> {
  return query<Zimmer>(
    `SELECT e.id, e.bezeichnung AS zimmer, p.bezeichnung AS wg,
            COALESCE(e.angebot_kaltmiete, letzte.kaltmiete)::text AS kalt,
            COALESCE(e.angebot_nebenkosten, letzte.nebenkosten)::text AS nebenkosten,
            CASE WHEN mv.ende IS NOT NULL THEN (mv.ende + 1)::text
                 WHEN mv.id IS NULL THEN greatest(current_date, e.verfuegbar_ab)::text END AS frei_ab,
            CASE WHEN mv.ende IS NULL THEN mv.mieter END AS mieter,
            CASE WHEN mv.ende IS NULL THEN mv.id END AS mieter_mv,
            COALESCE(mv.gekuendigt, false) AS gekuendigt,
            EXISTS (SELECT 1 FROM zimmerbuchung b WHERE b.einheit_id = e.id AND b.status IN ('angeboten','unterschrieben','bezahlt')
                       AND (b.status <> 'angeboten' OR b.frist > now())) AS reserviert,
            (e.vermarktung = 'im_bau') AS im_bau
       FROM einheit e
       JOIN objekt o ON o.id = e.objekt_id AND o.name = $1
       LEFT JOIN einheit p ON p.id = e.eltern_id
       -- Das zuletzt endende Mietverhältnis gewinnt, eines ohne Ende zuerst.
       LEFT JOIN LATERAL (
            SELECT m.id, m.ende, k.anzeigename AS mieter,
                   (m.status = 'gekuendigt' OR EXISTS (SELECT 1 FROM kuendigung q WHERE q.mietverhaeltnis_id = m.id
                                                          AND q.zurueckgenommen_am IS NULL)) AS gekuendigt
              FROM mietverhaeltnis m JOIN kontakt k ON k.id = m.kontakt_id
             WHERE (m.einheit_id = e.id OR m.einheit_id = e.eltern_id) AND m.status <> 'beendet'
               AND (m.ende IS NULL OR m.ende >= current_date)
             ORDER BY m.ende DESC NULLS FIRST LIMIT 1) mv ON true
       LEFT JOIN LATERAL (
            SELECT m.kaltmiete, m.nebenkosten FROM mietverhaeltnis m
             WHERE m.einheit_id = e.id AND m.kaltmiete IS NOT NULL AND m.nebenkosten IS NOT NULL
             ORDER BY m.beginn DESC LIMIT 1) letzte ON true
      WHERE e.art = 'wohnen' AND e.bezeichnung ~ '^Zimmer [0-9]+([.][0-9]+)?$' AND e.vermarktung <> 'nicht_anbieten'
        AND (mv.id IS NOT NULL OR e.belegung_gepflegt OR e.vermarktung = 'im_bau' OR letzte.kaltmiete IS NOT NULL)
      ORDER BY (mv.id IS NOT NULL AND mv.ende IS NULL AND NOT COALESCE(mv.gekuendigt,false)), mv.ende NULLS FIRST, e.bezeichnung`,
    [VERTRAGSHAUS]);
}
