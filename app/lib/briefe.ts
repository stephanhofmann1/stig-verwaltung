import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { PDFDocument } from "pdf-lib";

import { one, query, tx } from "./db";
import { ABLAGE } from "./belege";
import { ablagePfad } from "./dokumente";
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
        a.mietverhaeltnisId ?? null,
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
  });

  const art = artAusVorgang(n.kategorie, n.betreff);
  return legeAn({
    inhalt: pdf,
    dateiname: `${art}-${heute.toISOString().slice(0, 10)}.pdf`,
    art,
    betreff: n.betreff.replace(/ -- /g, " – "),
    // Mahnung und Erinnerung als Einwurf-Einschreiben: Der Zugang muss
    // sich beweisen lassen, sonst tritt der Verzug im Streit nicht ein.
    einschreiben: art === "sonstiges" ? "kein" : "einwurf",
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
    `SELECT id, vorgang_id, mietverhaeltnis_id, art, betreff, empfaenger, dateiname,
            groesse_bytes, seiten, einschreiben, farbe, duplex, status,
            probe_job_id, probe_am, probe_kosten, probe_anschrift,
            job_id, modus, kosten, lxp_status, sendungsnummer, zustellstatus, fehler,
            angelegt_am, angelegt_von, freigegeben_am, freigegeben_von,
            uebermittelt_am, geprueft_am
       FROM brief
      ORDER BY angelegt_am DESC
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

  const offen = await query<{ id: string; job_id: string; vorgang_id: string | null; status: string }>(
    `SELECT id, job_id, vorgang_id, status FROM brief
      WHERE modus = 'live' AND job_id IS NOT NULL
        AND status IN ('uebermittelt','versendet')`,
  );
  const ergebnis = { geprueft: 0, versendet: 0, zugestellt: 0, fehler: [] as string[], unterbrochen: haengend.length };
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
        await vermerke(b, `brief_${status}`, {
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
