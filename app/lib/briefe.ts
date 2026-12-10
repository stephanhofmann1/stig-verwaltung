import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";

import { one, query, tx } from "./db";
import { ABLAGE } from "./belege";
import { ablagePfad } from "./dokumente";
import { legeInAkten } from "./akten";
import { lieseBeleg } from "./belegtext";
import { BRIEF_STATUS_TEXT } from "./briefstatus";
import { heuteIso } from "./formate";
import { entschluessele, verschluessele } from "./fints/geheimnis";
import {
  auftrag,
  deuteStand,
  guthaben as lxpGuthaben,
  LxpFehler,
  LXP_GRENZE_BYTES,
  uebermittle,
  type Einschreiben,
  type LxpModus,
  type LxpZugang,
  type Transport,
} from "./letterxpress";
import { FENSTER, SEITE, setzeBrief } from "./briefsatz";

/**
 * Briefe: anlegen, proben, versenden, nachverfolgen.
 *
 * Der Ablauf, und warum er so ist:
 *
 *   1. ANLEGEN. Aus einer hochgeladenen PDF (z. B. Nebenkostenabrechnung)
 *      oder aus einem Mail-Entwurf (z. B. Mahnung an einen Mieter ohne
 *      Mailadresse). Die Anschrift wird dabei aus dem FENSTER gelesen,
 *      nicht eingetippt: Maßgeblich ist, was LetterXpress druckt.
 *   2. PROBELAUF. Übermittelt im Testmodus. LetterXpress legt den Brief
 *      in den Postkorb, druckt nichts und meldet, welche Anschrift es
 *      erkannt hat und was er kostet.
 *   3. VERSENDEN. Nur nach einem Probelauf, nur durch einen Menschen und
 *      nur, wenn der Zugang auf "live" steht.
 *   4. NACHVERFOLGEN. Der Zeitplaner fragt Sendungsnummer und
 *      Zustellstatus ab (api/aufgaben/briefstatus).
 *
 * Oben die reinen Funktionen -- alles, was darüber entscheidet, ob ein
 * Brief hinausgehen darf. Sie sind in tests/briefe.test.ts nachgestellt.
 */

export const ABLAGE_BRIEFE = join(ABLAGE, "briefe");

export type Briefart = "nebenkostenabrechnung" | "zahlungserinnerung" | "mahnung" | "sonstiges";
export const BRIEFARTEN: Briefart[] = [
  "nebenkostenabrechnung",
  "zahlungserinnerung",
  "mahnung",
  "sonstiges",
];
export const EINSCHREIBEN: Einschreiben[] = ["einwurf", "uebergabe", "kein"];

export interface BriefZeile {
  id: string;
  vorgang_id: string | null;
  mietverhaeltnis_id: string | null;
  art: Briefart;
  betreff: string;
  empfaenger: string;
  dateiname: string;
  groesse_bytes: string;
  seiten: number;
  einschreiben: Einschreiben;
  farbe: boolean;
  duplex: boolean;
  status: string;
  probe_job_id: string | null;
  probe_am: string | null;
  probe_kosten: string | null;
  probe_anschrift: string | null;
  job_id: string | null;
  modus: LxpModus | null;
  kosten: string | null;
  lxp_status: string | null;
  sendungsnummer: string | null;
  zustellstatus: string | null;
  fehler: string | null;
  angelegt_am: string;
  angelegt_von: string | null;
  freigegeben_am: string | null;
  freigegeben_von: string | null;
  uebermittelt_am: string | null;
  geprueft_am: string | null;
  /** Das Dokument in den Akten, sobald der Brief übermittelt ist (db/046). */
  dokument_id: string | null;
  /** Name am Mietverhältnis, wenn der Brief einem zugeordnet ist. */
  mieter: string | null;
  /** Das Haus, in dessen Akten der Brief liegt (sonst das des Mietverhältnisses). */
  objekt_id: string | null;
  /** Der Aktenordner, in dem das Dokument des Briefs liegt. */
  akten_ordner: string | null;
}

// ---------------------------------------------------------------------------
// Reine Funktionen
// ---------------------------------------------------------------------------

export interface Pruefung {
  ok: boolean;
  grund?: string;
}

/** Zerlegt eine Anschrift in Zeilen, leere fallen weg. */
export function anschriftZeilen(text: string): string[] {
  return text
    .replace(/\r\n?/g, "\n")
    .split("\n")
    .map((z) => z.replace(/\s+/g, " ").trim())
    .filter(Boolean);
}

/**
 * Ist das eine zustellbare Inlandsanschrift?
 *
 * Geprüft wird nur, was sich ohne Adressdatenbank sicher sagen lässt:
 * mindestens Name und Ort, höchstens sechs Zeilen, und die letzte Zeile
 * beginnt mit einer fünfstelligen Postleitzahl. Ausland lehnt das
 * bewusst ab -- Einschreiben gibt es bei LetterXpress nur national.
 */
export function pruefeAnschrift(zeilen: string[]): Pruefung {
  if (zeilen.length < 2) {
    return { ok: false, grund: "Die Anschrift braucht mindestens Name und Ort." };
  }
  if (zeilen.length > 6) {
    return { ok: false, grund: `Die Anschrift hat ${zeilen.length} Zeilen, ins Fenster passen höchstens 6.` };
  }
  const letzte = zeilen[zeilen.length - 1];
  if (!/^\d{5}\s+\S/.test(letzte)) {
    return {
      ok: false,
      grund: `Die letzte Zeile der Anschrift ("${letzte}") beginnt nicht mit einer Postleitzahl.`,
    };
  }
  return { ok: true };
}

export interface Textstueck {
  str: string;
  /** Punkt von links. */
  x: number;
  /** Punkt von unten (pdf-Koordinaten). */
  y: number;
}

/**
 * Was im Fenster steht, Zeile für Zeile.
 *
 * Gelesen wird nur die Anschriftzone (62,7–90 mm von oben), nicht die
 * Vermerkzone darüber -- dort steht die Rücksendeangabe, und die ist
 * nicht der Empfänger. Stücke auf derselben Grundlinie (±2 pt) bilden
 * eine Zeile.
 */
export function fensterZeilen(stuecke: Textstueck[], seitenhoehe = SEITE.hoehe): string[] {
  const toleranz = 2;
  const imFenster = stuecke.filter((s) => {
    const vonOben = seitenhoehe - s.y;
    return (
      s.str.trim() !== "" &&
      s.x >= FENSTER.links - toleranz &&
      s.x <= FENSTER.rechts &&
      vonOben >= FENSTER.anschriftOben - toleranz &&
      vonOben <= FENSTER.unten + toleranz
    );
  });

  const zeilen: { y: number; teile: Textstueck[] }[] = [];
  for (const s of imFenster.sort((a, b) => b.y - a.y)) {
    const z = zeilen.find((z) => Math.abs(z.y - s.y) <= 2);
    if (z) z.teile.push(s);
    else zeilen.push({ y: s.y, teile: [s] });
  }
  return zeilen
    .sort((a, b) => b.y - a.y)
    .map((z) =>
      z.teile
        .sort((a, b) => a.x - b.x)
        .map((t) => t.str)
        .join(" ")
        .replace(/\s+/g, " ")
        .trim(),
    )
    .filter(Boolean);
}

/** Darf ein Probelauf gemacht werden? */
export function darfProbelauf(b: { status: string }, zugang: { benutzer: string } | null): Pruefung {
  if (!zugang) return { ok: false, grund: "Es ist kein LetterXpress-Zugang hinterlegt." };
  if (b.status !== "entwurf") {
    return { ok: false, grund: `Der Brief steht auf "${b.status}" -- geprobt wird nur ein Entwurf.` };
  }
  return { ok: true };
}

/**
 * Darf dieser Brief jetzt verbindlich hinaus?
 *
 * Vier Bedingungen, und jede hat einen Grund:
 *   - nur ein Entwurf (ein übermittelter Brief ist bezahlt)
 *   - nur nach einem Probelauf (nur er zeigt, ob die Anschrift gelesen wird)
 *   - nur mit Zugang im Modus "live" (sonst ginge er in den Postkorb und
 *     stünde hier als versendet)
 *   - nur durch die Verwaltung (Rolle prüft die Route)
 */
export function darfVersenden(
  b: { status: string; probe_job_id: string | number | null },
  zugang: { modus: LxpModus } | null,
): Pruefung {
  if (!zugang) return { ok: false, grund: "Es ist kein LetterXpress-Zugang hinterlegt." };
  if (b.status !== "entwurf") {
    return { ok: false, grund: `Der Brief steht auf "${b.status}" und wird nicht noch einmal versendet.` };
  }
  if (b.probe_job_id === null || b.probe_job_id === undefined) {
    return {
      ok: false,
      grund:
        "Erst einen Probelauf machen. Er zeigt, ob LetterXpress die Anschrift " +
        "im Fenster liest, und was der Brief kostet.",
    };
  }
  if (zugang.modus !== "live") {
    return {
      ok: false,
      grund:
        'Der Zugang steht auf "Test". Probeläufe gehen, verschickt wird erst, ' +
        'wenn er auf "Live" gestellt ist.',
    };
  }
  return { ok: true };
}

/** Welche Briefart ein Mail-Entwurf ergibt. */
export function artAusVorgang(kategorie: string | null, betreff: string): Briefart {
  if (kategorie !== "mahnwesen") return "sonstiges";
  return /^\s*mahnung/i.test(betreff) ? "mahnung" : "zahlungserinnerung";
}

/** "-- " aus dem Mailtext wird im Brief zum Gedankenstrich. */
export function briefText(mailtext: string): string {
  return mailtext.replace(/ -- /g, " – ").replace(/\n{3,}/g, "\n\n").trim();
}

// ---------------------------------------------------------------------------
// Empfänger erkennen, Akte benennen
// ---------------------------------------------------------------------------

/**
 * Zeilen im Fenster, die kein Name sind: Anrede und Zusätze.
 * "Herrn" steht in der Anschrift für sich allein (DIN 5008).
 */
const ANREDE = /^(herrn?|frau|familie|firma|an|eheleute|z\.?\s*hd\.?.*|c\/o.*)$/i;

/** Der Name des Empfängers: die erste Zeile im Fenster, die keine Anrede ist. */
export function empfaengerName(anschrift: string[]): string {
  for (const z of anschrift) {
    const t = z.trim();
    // "Herrn Waldemar Biskup" auf einer Zeile: Die Anrede gehört nicht
    // zum Namen. "Familie Müller" bleibt -- da ist sie der Name.
    if (t && !ANREDE.test(t)) return t.replace(/^(herrn?|frau)\s+(?=\S)/i, "");
  }
  return anschrift.map((z) => z.trim()).find(Boolean) ?? "";
}

/** Klein, ohne Akzente, ß als ss, nur Buchstaben und Ziffern in Wörtern. */
export function namensWoerter(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/ß/g, "ss")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 2);
}

/**
 * Zwei Namensteile gelten als gleich, wenn sie gleich sind oder sich nur
 * um eine Endung von höchstens zwei Buchstaben unterscheiden.
 *
 * Gebraucht, weil derselbe Mieter in den Unterlagen verschieden geschrieben
 * steht: "Biskup" im Messenger, "Biskups" in der Endabrechnung, "Jannis"
 * im Telefonbuch, "Janis" im Vertrag. Eine weichere Regel (Tippabstand)
 * würde auch "Mayer" und "Meyer" zusammenwerfen -- zwei Menschen.
 */
function gleichesWort(a: string, b: string): boolean {
  if (a === b) return true;
  const [k, l] = a.length <= b.length ? [a, b] : [b, a];
  return k.length >= 4 && l.startsWith(k) && l.length - k.length <= 2;
}

export interface MvKandidat {
  id: string;
  name: string;
  beginn: string;
  ende: string | null;
}

/**
 * Zu welchem Mietverhältnis gehört ein Brief an diese Anschrift?
 *
 * Verglichen wird der Name im Fenster mit dem Namen am Mietverhältnis. Der
 * Nachname (letztes Wort des hinterlegten Namens) muss stimmen; jedes
 * weitere passende Wort zählt dazu. Bei Gleichstand gewinnt ein laufendes
 * Mietverhältnis vor einem beendeten, dann das jüngere.
 *
 * Lieber keine Zuordnung als eine falsche: Passen zwei verschiedene
 * Mieter gleich gut (zwei Geschwister, derselbe Nachname, kein Vorname
 * im Fenster), kommt null zurück -- dann bleibt der Brief ohne Mieter,
 * statt in der Akte des falschen zu landen.
 */
export function waehleMietverhaeltnis(
  anschrift: string[],
  kandidaten: MvKandidat[],
  heute = heuteIso(),
): string | null {
  const imFenster = namensWoerter(empfaengerName(anschrift));
  if (imFenster.length === 0) return null;
  const trifft = (w: string) => imFenster.some((f) => gleichesWort(w, f));

  const bewertet = kandidaten
    .map((k) => {
      const woerter = namensWoerter(k.name);
      const nachname = woerter[woerter.length - 1];
      if (!nachname || !trifft(nachname)) return null;
      const punkte = woerter.filter(trifft).length;
      const laeuft = k.ende === null || k.ende >= heute;
      return { k, punkte, laeuft };
    })
    .filter((x): x is { k: MvKandidat; punkte: number; laeuft: boolean } => x !== null)
    .sort(
      (a, b) =>
        b.punkte - a.punkte ||
        Number(b.laeuft) - Number(a.laeuft) ||
        b.k.beginn.localeCompare(a.k.beginn),
    );

  if (bewertet.length === 0) return null;
  const [erster, zweiter] = bewertet;
  if (
    zweiter &&
    zweiter.punkte === erster.punkte &&
    zweiter.laeuft === erster.laeuft &&
    namensWoerter(zweiter.k.name).join(" ") !== namensWoerter(erster.k.name).join(" ")
  ) {
    return null;
  }
  return erster.k.id;
}

export { BRIEF_STATUS_TEXT };

/** Der Ordner in den Akten, in dem versandte Briefe liegen. */
export const ORDNER_POSTAUSGANG = "Korrespondenz/Postausgang";

/**
 * Wie der Brief in den Akten heißt: Empfänger, Anlass, Tag.
 *
 * Der Dateiname taugt dafür nicht -- "Brief_Awolin_Zustimmung_Mietkaution_
 * 2026-12-07" ist ein Name für die Festplatte. Der Betreff aus dem
 * Mahnwesen dagegen ist schon ein Satz und bleibt, wie er ist.
 */
export function aktenBezeichnung(b: {
  betreff: string;
  empfaenger: string;
  uebermittelt_am: string | null;
}): string {
  const name = empfaengerName(b.empfaenger.split("\n"));
  const tag = b.uebermittelt_am
    ? new Intl.DateTimeFormat("de-DE", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        timeZone: "Europe/Berlin",
      }).format(new Date(b.uebermittelt_am))
    : "";
  // Der Name steht schon vorn ("Brief an …") -- im Dateinamen steht er
  // meist noch einmal ("Brief_Awolin_…").
  const imNamen = new Set(namensWoerter(name));
  const anlass = b.betreff
    .replace(/\.pdf$/i, "")
    .replace(/[_]+/g, " ")
    .replace(/\b\d{4}-\d{2}-\d{2}\b/g, "")
    .replace(/^\s*brief\s+/i, "")
    .split(/\s+/)
    .filter((w) => {
      const n = namensWoerter(w);
      return !(n.length === 1 && imNamen.has(n[0]));
    })
    .join(" ")
    .trim();
  const teile = [`Brief an ${name}`];
  if (anlass) teile.push(anlass);
  return `${teile.join(": ")}${tag ? ` (versendet ${tag})` : ""}`;
}

// ---------------------------------------------------------------------------
// PDF prüfen
// ---------------------------------------------------------------------------

async function ladePdfjs() {
  // Wie in lib/belegtext.ts: legacy-Build, Arbeiter ausdrücklich benennen,
  // sonst sucht pdfjs ihn im Bündel und scheitert lautlos.
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  if (!pdfjs.GlobalWorkerOptions.workerSrc) {
    try {
      const { createRequire } = await import("node:module");
      pdfjs.GlobalWorkerOptions.workerSrc = createRequire(import.meta.url).resolve(
        "pdfjs-dist/legacy/build/pdf.worker.mjs",
      );
    } catch {
      /* siehe lib/belegtext.ts */
    }
  }
  return pdfjs;
}

/** Liest die Anschrift aus dem Fenster der ersten Seite. */
export async function anschriftAusPdf(pdf: Uint8Array): Promise<string[]> {
  const pdfjs = await ladePdfjs();
  const dok = await pdfjs.getDocument({
    data: new Uint8Array(pdf),
    disableFontFace: true,
    useSystemFonts: false,
    isEvalSupported: false,
    verbosity: 0,
  }).promise;
  try {
    const seite = await dok.getPage(1);
    const hoehe = seite.view[3] - seite.view[1];
    const inhalt = await seite.getTextContent();
    const stuecke: Textstueck[] = [];
    for (const i of inhalt.items) {
      if (!("str" in i)) continue;
      stuecke.push({ str: i.str, x: i.transform[4], y: i.transform[5] });
    }
    return fensterZeilen(stuecke, hoehe);
  } finally {
    await dok.destroy();
  }
}

export interface PdfBefund {
  ok: boolean;
  grund?: string;
  seiten?: number;
  anschrift?: string[];
}

/**
 * Taugt diese Datei als Brief?
 *
 * PDF am Inhalt erkannt, nicht am Namen; höchstens 50 MB; erste Seite A4
 * hoch; und im Fenster steht eine Inlandsanschrift. Das Letzte ist die
 * wichtigste Prüfung: Eine Abrechnung, deren Anschrift zwei Zentimeter zu
 * hoch sitzt, sieht am Bildschirm einwandfrei aus.
 */
export async function pruefePdf(pdf: Uint8Array): Promise<PdfBefund> {
  if (Buffer.from(pdf.subarray(0, 5)).toString("latin1") !== "%PDF-") {
    return { ok: false, grund: "Die Datei ist kein PDF." };
  }
  if (pdf.byteLength > LXP_GRENZE_BYTES) {
    return { ok: false, grund: "Die Datei ist größer als 50 MB." };
  }
  let seiten: number;
  try {
    const dok = await PDFDocument.load(pdf, { updateMetadata: false });
    seiten = dok.getPageCount();
    const { width, height } = dok.getPage(0).getSize();
    if (Math.abs(width - SEITE.breite) > 6 || Math.abs(height - SEITE.hoehe) > 6) {
      return {
        ok: false,
        grund: `Die erste Seite ist nicht A4 hoch (${Math.round(width)} × ${Math.round(height)} pt).`,
      };
    }
  } catch (e) {
    return { ok: false, grund: `Das PDF lässt sich nicht lesen: ${(e as Error).message}` };
  }

  let anschrift: string[];
  try {
    anschrift = await anschriftAusPdf(pdf);
  } catch (e) {
    return { ok: false, grund: `Die Textebene lässt sich nicht lesen: ${(e as Error).message}` };
  }
  if (anschrift.length === 0) {
    return {
      ok: false,
      grund:
        "Im Fenster (62,7–90 mm von oben, 20–105 mm von links) steht keine " +
        "Anschrift. Entweder sitzt sie an anderer Stelle, oder das PDF ist " +
        "ein Scan ohne Text.",
    };
  }
  const p = pruefeAnschrift(anschrift);
  if (!p.ok) return { ok: false, grund: `Im Fenster gelesen: ${anschrift.join(" / ")}. ${p.grund}` };
  return { ok: true, seiten, anschrift };
}

// ---------------------------------------------------------------------------
// Zugang und Absender
// ---------------------------------------------------------------------------

export interface ZugangAnzeige {
  benutzer: string;
  modus: LxpModus;
  geaendert_am: string;
  geaendert_von: string | null;
}

/** Der Zugang ohne Schlüssel -- für die Anzeige. */
export async function zugangAnzeige(): Promise<ZugangAnzeige | null> {
  return one<ZugangAnzeige>(
    `SELECT benutzer, modus, geaendert_am, geaendert_von FROM briefzugang`,
  );
}

async function zugangVoll(): Promise<(LxpZugang & { modus: LxpModus }) | null> {
  const z = await one<{ benutzer: string; modus: LxpModus; schluessel_verschluesselt: Buffer }>(
    `SELECT benutzer, modus, schluessel_verschluesselt FROM briefzugang`,
  );
  if (!z) return null;
  return {
    benutzer: z.benutzer,
    modus: z.modus,
    schluessel: entschluessele(z.schluessel_verschluesselt),
  };
}

/**
 * Speichert den Zugang. Ein leerer Schlüssel behält den gespeicherten --
 * so lässt sich der Modus umstellen, ohne den Schlüssel neu einzugeben
 * (und ohne dass er dafür je wieder im Browser stehen müsste).
 */
export async function speichereZugang(e: {
  benutzer: string;
  schluessel: string;
  modus: LxpModus;
  wer: string;
}): Promise<void> {
  const benutzer = e.benutzer.trim();
  if (!benutzer) throw new Error("Der Benutzername fehlt.");
  if (e.modus !== "test" && e.modus !== "live") throw new Error("Unbekannter Modus.");
  const schluessel = e.schluessel.trim();

  if (schluessel) {
    await query(
      `INSERT INTO briefzugang (benutzer, schluessel_verschluesselt, modus, geaendert_von)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (mandant_id) DO UPDATE
          SET benutzer = EXCLUDED.benutzer,
              schluessel_verschluesselt = EXCLUDED.schluessel_verschluesselt,
              modus = EXCLUDED.modus,
              geaendert_von = EXCLUDED.geaendert_von,
              geaendert_am = now()`,
      [benutzer, verschluessele(schluessel), e.modus, e.wer],
    );
    return;
  }
  const geaendert = await query(
    `UPDATE briefzugang
        SET benutzer = $1, modus = $2, geaendert_von = $3, geaendert_am = now()
      RETURNING id`,
    [benutzer, e.modus, e.wer],
  );
  if (geaendert.length === 0) {
    throw new Error("Beim ersten Einrichten wird der API-Schlüssel gebraucht.");
  }
}

export async function guthaben(t?: Transport) {
  const z = await zugangVoll();
  if (!z) throw new Error("Es ist kein LetterXpress-Zugang hinterlegt.");
  return lxpGuthaben(z, t);
}

export async function postanschrift(): Promise<string[]> {
  const m = await one<{ postanschrift: string | null }>(`SELECT postanschrift FROM mandant`);
  return anschriftZeilen(m?.postanschrift ?? "");
}

export async function setzePostanschrift(text: string): Promise<void> {
  const zeilen = anschriftZeilen(text);
  const p = pruefeAnschrift(zeilen);
  if (!p.ok) throw new Error(`Absenderanschrift: ${p.grund}`);
  await query(`UPDATE mandant SET postanschrift = $1`, [zeilen.join("\n")]);
}

// ---------------------------------------------------------------------------
// Briefe anlegen
// ---------------------------------------------------------------------------

export interface Anlage {
  inhalt: Uint8Array;
  dateiname: string;
  art: Briefart;
  betreff: string;
  einschreiben: Einschreiben;
  farbe: boolean;
  duplex: boolean;
  mietverhaeltnisId?: string | null;
  vorgangId?: string | null;
  nachrichtId?: string | null;
  wer: string;
}

async function ablegen(inhalt: Uint8Array): Promise<{ pfad: string; hash: string }> {
  const daten = Buffer.from(inhalt);
  const hash = createHash("sha256").update(daten).digest("hex").slice(0, 24);
  const monat = new Date().toISOString().slice(0, 7);
  const pfad = ablagePfad(hash, ".pdf", monat, ABLAGE_BRIEFE);
  await mkdir(join(ABLAGE_BRIEFE, monat), { recursive: true });
  await writeFile(pfad, daten);
  return { pfad, hash };
}

/** Legt einen Brief als Entwurf an. Versendet nichts. */
export async function legeAn(a: Anlage): Promise<{ id: string; anschrift: string[] }> {
  if (!BRIEFARTEN.includes(a.art)) throw new Error("Unbekannte Briefart.");
  if (!EINSCHREIBEN.includes(a.einschreiben)) throw new Error("Unbekannte Einschreibenart.");
  const betreff = a.betreff.trim();
  if (!betreff) throw new Error("Der Betreff fehlt.");

  const befund = await pruefePdf(a.inhalt);
  if (!befund.ok) throw new Error(befund.grund);

  const { pfad, hash } = await ablegen(a.inhalt);

  // Ohne ausgewähltes Mietverhältnis: aus dem Namen im Fenster. Lieber
  // keins als ein falsches (waehleMietverhaeltnis).
  const mietverhaeltnisId =
    a.mietverhaeltnisId ?? (await mietverhaeltnisFuerAnschrift(befund.anschrift!));

  return tx(async (c) => {
    const r = await c.query<{ id: string }>(
      `INSERT INTO brief
         (vorgang_id, mietverhaeltnis_id, nachricht_id, art, betreff, empfaenger,
          dateiname, ablage_pfad, groesse_bytes, seiten, inhalt_hash,
          einschreiben, farbe, duplex, angelegt_von)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)
       RETURNING id`,
      [
        a.vorgangId ?? null,
        mietverhaeltnisId,
        a.nachrichtId ?? null,
        a.art,
        betreff,
        befund.anschrift!.join("\n"),
        a.dateiname,
        pfad,
        a.inhalt.byteLength,
        befund.seiten!,
        hash,
        a.einschreiben,
        a.farbe,
        a.duplex,
        a.wer,
      ],
    );
    const id = r.rows[0].id;

    if (a.nachrichtId) {
      // Die Mail-Fassung geht nicht mehr hinaus -- sonst bekäme der Mieter
      // dasselbe Schreiben zweimal, einmal davon ohne Nachweis.
      await c.query(
        `UPDATE nachricht SET status = 'verworfen' WHERE id = $1 AND status = 'entwurf'`,
        [a.nachrichtId],
      );
    }
    if (a.vorgangId) {
      await c.query(
        `INSERT INTO protokoll (vorgang_id, nachricht_id, ereignis, details)
         VALUES ($1, $2, 'brief_angelegt', $3::jsonb)`,
        [a.vorgangId, a.nachrichtId ?? null, JSON.stringify({ brief_id: id, wer: a.wer, art: a.art })],
      );
    }
    return { id, anschrift: befund.anschrift! };
  });
}

/**
 * Macht aus einem Mail-Entwurf einen Brief.
 *
 * Der Weg für Mieter ohne Mailadresse -- im Mahnwesen der Regelfall bei
 * Altmietern. Die Anschrift ist die am Kontakt hinterlegte; fehlt sie,
 * die des Objekts, in dem der Mieter wohnt.
 */
export async function ausEntwurf(nachrichtId: string, wer: string, heute = new Date()) {
  const n = await one<{
    id: string;
    status: string;
    richtung: string;
    betreff: string;
    koerper_text: string;
    vorgang_id: string;
    kategorie: string | null;
    kontakt_name: string | null;
    kontakt_anschrift: string | null;
    strasse: string | null;
    plz: string | null;
    ort: string | null;
  }>(
    `SELECT n.id, n.status, n.richtung, n.betreff, n.koerper_text, n.vorgang_id,
            v.kategorie, k.anzeigename AS kontakt_name, k.anschrift AS kontakt_anschrift,
            o.strasse, o.plz, o.ort
       FROM nachricht n
       JOIN vorgang v ON v.id = n.vorgang_id
       LEFT JOIN kontakt k ON k.id = v.kontakt_id
       LEFT JOIN einheit e ON e.id = v.einheit_id
       LEFT JOIN objekt o ON o.id = COALESCE(v.objekt_id, e.objekt_id)
      WHERE n.id = $1`,
    [nachrichtId],
  );
  if (!n) throw new Error("Entwurf nicht gefunden.");
  if (n.richtung !== "aus" || n.status !== "entwurf") {
    throw new Error(`Die Nachricht ist kein offener Entwurf (Status "${n.status}").`);
  }
  if (!n.kontakt_name) throw new Error("Am Vorgang hängt kein Kontakt -- an wen soll der Brief?");

  const empfaenger = n.kontakt_anschrift
    ? [n.kontakt_name, ...anschriftZeilen(n.kontakt_anschrift)]
    : n.strasse && n.plz && n.ort
      ? [n.kontakt_name, n.strasse, `${n.plz} ${n.ort}`]
      : [];
  const pe = pruefeAnschrift(empfaenger);
  if (!pe.ok) {
    throw new Error(
      `Für ${n.kontakt_name} gibt es keine brauchbare Anschrift. ${pe.grund ?? ""}`.trim(),
    );
  }

  const absender = await postanschrift();
  if (!pruefeAnschrift(absender).ok) {
    throw new Error("Die Absenderanschrift ist nicht gepflegt (Seite Briefversand).");
  }

  const mv = await one<{ id: string }>(
    `SELECT p.details ->> 'mietverhaeltnis_id' AS id
       FROM protokoll p
      WHERE p.vorgang_id = $1 AND p.details ? 'mietverhaeltnis_id'
      ORDER BY p.zeitpunkt DESC LIMIT 1`,
    [n.vorgang_id],
  );

  const art = artAusVorgang(n.kategorie, n.betreff);
  // Mahnung und Erinnerung als Einwurf-Einschreiben: Der Zugang muss
  // sich beweisen lassen, sonst tritt der Verzug im Streit nicht ein.
  // Vor dem Satz entschieden, weil die Anschrift beim Einschreiben eine
  // Zeile tiefer steht (Vermerk der Post, siehe lib/briefsatz.ts).
  const einschreiben = art === "sonstiges" ? "kein" : "einwurf";

  const pdf = await setzeBrief({
    absender,
    empfaenger,
    datum: new Intl.DateTimeFormat("de-DE", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
      timeZone: "Europe/Berlin",
    }).format(heute),
    betreff: n.betreff.replace(/ -- /g, " – "),
    text: briefText(n.koerper_text),
    unterzeichner: absender[0],
    einschreiben: einschreiben !== "kein",
  });

  return legeAn({
    inhalt: pdf,
    dateiname: `${art}-${heute.toISOString().slice(0, 10)}.pdf`,
    art,
    betreff: n.betreff.replace(/ -- /g, " – "),
    einschreiben,
    farbe: false,
    duplex: true,
    mietverhaeltnisId: mv?.id ?? null,
    vorgangId: n.vorgang_id,
    nachrichtId: n.id,
    wer,
  });
}

// ---------------------------------------------------------------------------
// Lesen
// ---------------------------------------------------------------------------

export async function briefe(grenze = 200): Promise<BriefZeile[]> {
  return query<BriefZeile>(
    `SELECT b.id, b.vorgang_id, b.mietverhaeltnis_id, b.dokument_id, b.art, b.betreff,
            b.empfaenger, b.dateiname, b.groesse_bytes, b.seiten, b.einschreiben, b.farbe,
            b.duplex, b.status, b.probe_job_id, b.probe_am, b.probe_kosten, b.probe_anschrift,
            b.job_id, b.modus, b.kosten, b.lxp_status, b.sendungsnummer, b.zustellstatus,
            b.fehler, b.angelegt_am, b.angelegt_von, b.freigegeben_am, b.freigegeben_von,
            b.uebermittelt_am, b.geprueft_am,
            k.anzeigename AS mieter,
            -- Wo der Brief in den Akten liegt: dort, wo sein Dokument
            -- tatsächlich steht. Wer es in den Akten verschiebt (etwa einen
            -- Brief an einen früheren Mieter ohne Mietverhältnis aus
            -- "Allgemein" ins Haus), dem folgt der Link.
            COALESCE(d.objekt_id, e.objekt_id) AS objekt_id,
            CASE WHEN d.ordner = '' AND (d.einheit_id IS NOT NULL OR d.mietverhaeltnis_id IS NOT NULL)
                 THEN 'Mieter' ELSE d.ordner END AS akten_ordner
       FROM brief b
       LEFT JOIN mietverhaeltnis mv ON mv.id = b.mietverhaeltnis_id
       LEFT JOIN kontakt k ON k.id = mv.kontakt_id
       LEFT JOIN einheit e ON e.id = mv.einheit_id
       LEFT JOIN dokument d ON d.id = b.dokument_id
      ORDER BY b.angelegt_am DESC
      LIMIT $1`,
    [grenze],
  );
}

export async function briefMitDatei(id: string) {
  const b = await one<BriefZeile & { ablage_pfad: string }>(
    `SELECT b.*, b.ablage_pfad FROM brief b WHERE b.id = $1`,
    [id],
  );
  if (!b) return null;
  return { brief: b, inhalt: await readFile(b.ablage_pfad) };
}

/** Die Briefe an ein Mietverhältnis, neueste zuerst -- für dessen Seite. */
/** Die Spalten eines Briefs ohne Mieterangaben -- für die Listen am Mieter und am Vorgang. */
const BRIEF_SPALTEN = `id, vorgang_id, mietverhaeltnis_id, dokument_id, art, betreff, empfaenger,
            dateiname, groesse_bytes, seiten, einschreiben, farbe, duplex, status,
            probe_job_id, probe_am, probe_kosten, probe_anschrift,
            job_id, modus, kosten, lxp_status, sendungsnummer, zustellstatus, fehler,
            angelegt_am, angelegt_von, freigegeben_am, freigegeben_von,
            uebermittelt_am, geprueft_am, NULL::text AS mieter, NULL::uuid AS objekt_id,
            NULL::text AS akten_ordner`;

/** Die Briefe an einen Mieter, jüngster zuerst. Verworfene nicht. */
export async function briefeZumMietverhaeltnis(mietverhaeltnisId: string): Promise<BriefZeile[]> {
  return query<BriefZeile>(
    `SELECT ${BRIEF_SPALTEN}
       FROM brief
      WHERE mietverhaeltnis_id = $1 AND status <> 'verworfen'
      ORDER BY coalesce(uebermittelt_am, angelegt_am) DESC`,
    [mietverhaeltnisId],
  );
}

/** Die Briefe, die aus einem Vorgang heraus entstanden sind. Verworfene nicht. */
export async function briefeZumVorgang(vorgangId: string): Promise<BriefZeile[]> {
  return query<BriefZeile>(
    `SELECT ${BRIEF_SPALTEN}
       FROM brief
      WHERE vorgang_id = $1 AND status <> 'verworfen'
      ORDER BY coalesce(uebermittelt_am, angelegt_am) DESC`,
    [vorgangId],
  );
}

// ---------------------------------------------------------------------------
// Zuordnung und Akten
// ---------------------------------------------------------------------------

/** Alle Mietverhältnisse mit dem Namen des Mieters (RLS: nur der eigene Mandant). */
async function mvKandidaten(): Promise<MvKandidat[]> {
  return query<MvKandidat>(
    `SELECT mv.id, k.anzeigename AS name, mv.beginn::text AS beginn, mv.ende::text AS ende
       FROM mietverhaeltnis mv
       JOIN kontakt k ON k.id = mv.kontakt_id`,
  );
}

/** Das Mietverhältnis zum Namen im Fenster, oder null, wenn es nicht eindeutig ist. */
export async function mietverhaeltnisFuerAnschrift(anschrift: string[]): Promise<string | null> {
  return waehleMietverhaeltnis(anschrift, await mvKandidaten());
}

/**
 * Legt einen verbindlich übermittelten Brief in die Akten.
 *
 * Briefe an Mieter hängen am Mietverhältnis -- so stehen sie auf dessen
 * Seite und in den Akten des Hauses. Alle anderen liegen in den
 * allgemeinen Akten. Der Ordner ist in beiden Fällen
 * "Korrespondenz/Postausgang": ein Ort, an dem alles steht, was
 * hinausgegangen ist, gleich an wen.
 *
 * Der Volltext kommt mit, damit die Suche in den Akten den Brief findet.
 * Ein Brief ohne Mieter wird hier noch einmal zugeordnet -- die beiden
 * ersten Briefe (Awolin, Biskup) sind verschickt worden, bevor es die
 * Zuordnung gab.
 *
 * Wirft nicht in den Versand hinein: Wer das aufruft, fängt Fehler ab. Ein
 * Brief, der hinausgegangen ist, bleibt hinausgegangen, auch wenn die Akte
 * nicht angelegt werden konnte -- der Zeitplaner versucht es wieder.
 */
export async function legeBriefInAkten(id: string): Promise<string | null> {
  const geladen = await briefMitDatei(id);
  if (!geladen) return null;
  const b = geladen.brief as BriefZeile & { dokument_id: string | null };
  if (b.dokument_id) return b.dokument_id;
  if (b.modus !== "live" || !["uebermittelt", "versendet", "zugestellt"].includes(b.status)) {
    return null;
  }

  let mv = b.mietverhaeltnis_id;
  if (!mv) {
    mv = await mietverhaeltnisFuerAnschrift(b.empfaenger.split("\n"));
    if (mv) {
      await query(`UPDATE brief SET mietverhaeltnis_id = $2 WHERE id = $1 AND mietverhaeltnis_id IS NULL`, [
        id,
        mv,
      ]);
    }
  }

  const text = await lieseBeleg(geladen.inhalt);
  const absender = (await postanschrift())[0] ?? null;
  // Deutsches Datum, nicht UTC: Ein Brief um 0:21 Uhr gehört zum neuen Tag.
  const tag = b.uebermittelt_am ? heuteIso(new Date(b.uebermittelt_am)) : null;

  const ergebnis = await legeInAkten({
    objekt_id: null,
    mietverhaeltnis_id: mv,
    ordner: ORDNER_POSTAUSGANG,
    art: "brief",
    bezeichnung: aktenBezeichnung(b),
    dateiname: b.dateiname.toLowerCase().endsWith(".pdf") ? b.dateiname : `${b.dateiname}.pdf`,
    inhalt: new Uint8Array(geladen.inhalt),
    mime: "application/pdf",
    endung: ".pdf",
    quelle: "postausgang",
    dokumentdatum: tag,
    absender,
    volltext: text.text || null,
    vorgang_id: b.vorgang_id,
  });

  await query(`UPDATE brief SET dokument_id = $2 WHERE id = $1`, [id, ergebnis.id]);
  await vermerke(b, "brief_abgelegt", { wer: "system", dokument_id: ergebnis.id });
  return ergebnis.id;
}

/**
 * Trägt versandte Briefe nach, die noch keine Akte haben.
 *
 * Läuft nach jedem Versand, im Zeitplaner und beim Öffnen von /briefe.
 * Hat nichts zu tun, kostet es eine Abfrage.
 */
export async function nachtragenInAkten(): Promise<{ abgelegt: number; fehler: string[] }> {
  const offen = await query<{ id: string }>(
    `SELECT id FROM brief
      WHERE dokument_id IS NULL AND modus = 'live'
        AND status IN ('uebermittelt','versendet','zugestellt')
      ORDER BY uebermittelt_am
      LIMIT 50`,
  );
  const ergebnis = { abgelegt: 0, fehler: [] as string[] };
  for (const { id } of offen) {
    try {
      if (await legeBriefInAkten(id)) ergebnis.abgelegt++;
    } catch (e) {
      ergebnis.fehler.push(`Brief ${id.slice(0, 8)}: ${(e as Error).message}`);
    }
  }
  return ergebnis;
}

// ---------------------------------------------------------------------------
// Probelauf, Versand, Nachverfolgung
// ---------------------------------------------------------------------------

function optionen(b: BriefZeile) {
  return {
    einschreiben: b.einschreiben,
    farbe: b.farbe,
    duplex: b.duplex,
    notiz: `${b.betreff} (${b.id.slice(0, 8)})`,
  };
}

async function vermerke(b: { vorgang_id: string | null; id: string }, ereignis: string, details: object) {
  if (!b.vorgang_id) return;
  await query(
    `INSERT INTO protokoll (vorgang_id, ereignis, details) VALUES ($1, $2, $3::jsonb)`,
    [b.vorgang_id, ereignis, JSON.stringify({ brief_id: b.id, ...details })],
  );
}

/** Übermittelt im Testmodus. Ändert den Status nicht. */
export async function probelauf(id: string, wer: string, t?: Transport) {
  const geladen = await briefMitDatei(id);
  if (!geladen) throw new Error("Brief nicht gefunden.");
  const z = await zugangVoll();
  const p = darfProbelauf(geladen.brief, z);
  if (!p.ok) throw new Error(p.grund);

  const stand = await uebermittle(z!, geladen.inhalt, optionen(geladen.brief), "test", t);
  await query(
    `UPDATE brief
        SET probe_job_id = $2, probe_am = now(), probe_kosten = $3,
            probe_anschrift = $4, fehler = NULL
      WHERE id = $1`,
    [id, stand.jobId, stand.kosten, stand.erkannteAnschrift],
  );
  await vermerke(geladen.brief, "brief_probelauf", { wer, job_id: stand.jobId, kosten: stand.kosten });
  return stand;
}

/**
 * Versendet verbindlich.
 *
 * Die Sperre steht in der Datenbank, nicht im Browser: Der Status wird
 * in EINEM Update von "entwurf" auf "wird_uebermittelt" gesetzt. Ein
 * zweiter Klick findet keinen Entwurf mehr und bricht ab, bevor
 * irgendetwas an LetterXpress geht.
 *
 * Kommt keine Antwort, bleibt der Brief auf "fehler" mit dem Hinweis,
 * im LetterXpress-Konto nachzusehen -- und nicht auf "entwurf". Ein
 * Entwurf lädt zum nochmal Drücken ein, und dann zahlt man womöglich
 * zwei Einschreiben.
 */
export async function versende(id: string, wer: string, t?: Transport) {
  const geladen = await briefMitDatei(id);
  if (!geladen) throw new Error("Brief nicht gefunden.");
  const z = await zugangVoll();
  const p = darfVersenden(geladen.brief, z);
  if (!p.ok) throw new Error(p.grund);

  let gesperrt: { id: string } | null;
  try {
    gesperrt = await one<{ id: string }>(
      `UPDATE brief
          SET status = 'wird_uebermittelt', modus = 'live',
              freigegeben_am = now(), freigegeben_von = $2, fehler = NULL
        WHERE id = $1 AND status = 'entwurf' AND probe_job_id IS NOT NULL
        RETURNING id`,
      [id, wer],
    );
  } catch (e) {
    if ((e as { code?: string }).code === "23505") {
      throw new Error("Genau diese Datei ist bereits verbindlich versendet worden.");
    }
    throw e;
  }
  if (!gesperrt) throw new Error("Der Brief ist inzwischen nicht mehr im Entwurf.");

  try {
    const stand = await uebermittle(z!, geladen.inhalt, optionen(geladen.brief), "live", t);
    const status = deuteStand(stand);
    await query(
      `UPDATE brief
          SET status = $2, job_id = $3, kosten = $4, lxp_status = $5,
              sendungsnummer = $6, zustellstatus = $7, uebermittelt_am = now()
        WHERE id = $1`,
      [id, status, stand.jobId, stand.kosten, stand.lxpStatus, stand.sendungsnummer, stand.zustellstatus],
    );
    await vermerke(geladen.brief, "brief_versendet", {
      wer,
      job_id: stand.jobId,
      kosten: stand.kosten,
      einschreiben: geladen.brief.einschreiben,
    });
    try {
      await legeBriefInAkten(id);
    } catch {
      // Der Brief ist hinausgegangen; die Akte trägt der Zeitplaner nach
      // (nachtragenInAkten). Ein Fehler hier darf den Versand nicht als
      // gescheitert melden -- sonst drückt jemand noch einmal.
    }
    return { status, stand };
  } catch (e) {
    const ungewiss = e instanceof LxpFehler ? e.ungewiss : true;
    const meldung = (e as Error).message;
    if (ungewiss) {
      await query(
        `UPDATE brief SET status = 'fehler', fehler = $2 WHERE id = $1`,
        [
          id,
          `${meldung} -- Ob LetterXpress den Auftrag angenommen hat, ist unklar. ` +
            "Bitte im LetterXpress-Konto nachsehen und NICHT erneut versenden, " +
            "bevor das geklärt ist.",
        ],
      );
    } else {
      // Sicher abgelehnt: zurück in den Entwurf, die Freigabe gilt nicht mehr.
      await query(
        `UPDATE brief
            SET status = 'entwurf', modus = NULL, freigegeben_am = NULL,
                freigegeben_von = NULL, fehler = $2
          WHERE id = $1`,
        [id, meldung],
      );
    }
    throw e;
  }
}

export async function verwirf(id: string, wer: string): Promise<boolean> {
  const r = await query<{ id: string; vorgang_id: string | null }>(
    `UPDATE brief SET status = 'verworfen'
      WHERE id = $1 AND status = 'entwurf'
      RETURNING id, vorgang_id`,
    [id],
  );
  if (r[0]) await vermerke(r[0], "brief_verworfen", { wer });
  return r.length > 0;
}

/**
 * Der Lauf des Zeitplaners: Sendungsnummer und Zustellstatus holen.
 *
 * Fragt nur verbindlich übermittelte Briefe ab, die noch nicht
 * abgeschlossen sind. Ein Brief, der seit über zehn Minuten in
 * "wird_uebermittelt" hängt, hat seine Übermittlung nicht überlebt
 * (Neustart mitten im Versand) -- er wird als ungewiss gemeldet, nicht
 * still wieder zum Entwurf.
 */
export async function aktualisiereSendungen(t?: Transport) {
  const haengend = await query<{ id: string }>(
    `UPDATE brief
        SET status = 'fehler',
            fehler = 'Die Übermittlung wurde unterbrochen. Ob LetterXpress den ' ||
                     'Auftrag angenommen hat, ist unklar -- bitte im Konto nachsehen.'
      WHERE status = 'wird_uebermittelt' AND freigegeben_am < now() - interval '10 minutes'
      RETURNING id`,
  );

  // Versandte Briefe ohne Akte nachtragen -- auch dann, wenn heute keiner
  // mehr unterwegs ist.
  const akten = await nachtragenInAkten();

  const offen = await query<{ id: string; job_id: string; vorgang_id: string | null; status: string }>(
    `SELECT id, job_id, vorgang_id, status FROM brief
      WHERE modus = 'live' AND job_id IS NOT NULL
        AND status IN ('uebermittelt','versendet')`,
  );
  const ergebnis = {
    geprueft: 0,
    versendet: 0,
    zugestellt: 0,
    abgelegt: akten.abgelegt,
    fehler: [...akten.fehler],
    unterbrochen: haengend.length,
  };
  if (offen.length === 0) return ergebnis;

  const z = await zugangVoll();
  if (!z) {
    ergebnis.fehler.push("Es gibt übermittelte Briefe, aber keinen Zugang mehr.");
    return ergebnis;
  }

  for (const b of offen) {
    try {
      const stand = await auftrag(z, Number(b.job_id), "live", t);
      const status = deuteStand(stand);
      await query(
        `UPDATE brief
            SET status = $2, lxp_status = $3,
                sendungsnummer = COALESCE($4, sendungsnummer),
                zustellstatus = COALESCE($5, zustellstatus),
                geprueft_am = now()
          WHERE id = $1`,
        [b.id, status, stand.lxpStatus, stand.sendungsnummer, stand.zustellstatus],
      );
      ergebnis.geprueft++;
      if (status !== b.status) {
        if (status === "versendet") ergebnis.versendet++;
        if (status === "zugestellt") ergebnis.zugestellt++;
        // Ein Ereignis für jeden Wechsel, mit vorher/nachher -- so steht es
        // in der Vorgangsakte wie jede andere Änderung ("Briefstatus:
        // übermittelt → an die Post übergeben"). Früher hieß das Ereignis
        // brief_<status>; "brief_versendet" war damit doppelt belegt (Klick
        // auf Versenden UND Übergabe an die Post).
        await vermerke(b, "brief_status", {
          wer: "LetterXpress",
          vorher: BRIEF_STATUS_TEXT[b.status] ?? b.status,
          nachher: BRIEF_STATUS_TEXT[status] ?? status,
          sendungsnummer: stand.sendungsnummer,
          zustellstatus: stand.zustellstatus,
        });
      }
    } catch (e) {
      ergebnis.fehler.push(`Brief ${b.id.slice(0, 8)}: ${(e as Error).message}`);
    }
  }
  return ergebnis;
}
