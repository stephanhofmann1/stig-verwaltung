import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";

/**
 * Setzt einen Brief für das Fensterkuvert.
 *
 * Maße nach DIN 5008, Form B, und das aus gutem Grund: LetterXpress falzt
 * bei etwa 102 und 211 mm (eigenes Formblatt) -- das ist Form B. Steht die
 * Anschrift höher (Form A, ab 27 mm), liegt sie nach dem Falzen über dem
 * Fenster, und der Brief kommt als unzustellbar zurück oder gar nicht an.
 *
 * Alle Angaben in Punkt, gemessen von OBEN, wie man einen Brief liest.
 * pdf-lib misst von unten; umgerechnet wird nur in y().
 *
 * Diese Maße prüft lib/briefe.ts beim Hochladen fremder PDFs
 * (anschriftAusPdf) -- dieselben Zahlen, deshalb hier exportiert.
 */

const MM = 72 / 25.4;
export const SEITE = { breite: 595.28, hoehe: 841.89 };

export const FENSTER = {
  links: 20 * MM,
  rechts: 105 * MM,
  /** Beginn der Zusatz- und Vermerkzone (Rücksendeangabe, Einschreiben). */
  oben: 45 * MM,
  /** Beginn der Anschriftzone. Hier beginnt die Anschrift. */
  anschriftOben: 62.7 * MM,
  unten: 90 * MM,
};

/** Linker Textrand: Fenster plus 5 mm Innenabstand. */
export const RAND_LINKS = 25 * MM;
const RAND_RECHTS = SEITE.breite - 20 * MM;

/** Erste Grundlinie der Anschrift und Zeilenabstand. */
export const ANSCHRIFT_ERSTE_ZEILE = 190;
export const ANSCHRIFT_ZEILENABSTAND = 12.5;
export const ANSCHRIFT_MAX_ZEILEN = 6;

const GRAU = rgb(0.35, 0.35, 0.35);
const SCHWARZ = rgb(0, 0, 0);

export interface Briefdaten {
  /** Absender, mehrzeilig: Name, Straße, PLZ Ort. */
  absender: string[];
  /** Anschrift im Fenster, eine Zeile je Eintrag. */
  empfaenger: string[];
  /** Fertig formatiert, z. B. "23.11.2026". */
  datum: string;
  betreff: string;
  /** Der Brieftext. Leerzeilen trennen Absätze. */
  text: string;
  /** Steht unter dem Text, z. B. der Name des Absenders. */
  unterzeichner?: string;
}

/**
 * Ersetzt, was die Standardschrift nicht darstellen kann.
 *
 * Helvetica in pdf-lib kennt nur WinAnsi. Umlaute, ß, € und § sind dabei;
 * ein Emoji oder ein typografisches Zeichen aus einer Mail ist es nicht,
 * und pdf-lib wirft dann mitten im Satz. Ein Fragezeichen im Brief ist
 * besser als kein Brief -- und es fällt beim Gegenlesen auf.
 */
export function darstellbar(text: string, font: PDFFont): string {
  let aus = "";
  for (const ch of text.normalize("NFC")) {
    const ersatz = ch === "‑" || ch === "‐" ? "-" : ch === " " ? " " : ch;
    try {
      font.encodeText(ersatz);
      aus += ersatz;
    } catch {
      aus += "?";
    }
  }
  return aus;
}

/** Bricht einen Absatz in Zeilen, die in die Breite passen. */
export function umbreche(
  absatz: string,
  font: PDFFont,
  groesse: number,
  breite: number,
): string[] {
  const woerter = absatz.split(/\s+/).filter(Boolean);
  const zeilen: string[] = [];
  let zeile = "";
  for (const w of woerter) {
    const probe = zeile ? `${zeile} ${w}` : w;
    if (font.widthOfTextAtSize(probe, groesse) <= breite || !zeile) {
      zeile = probe;
    } else {
      zeilen.push(zeile);
      zeile = w;
    }
  }
  if (zeile) zeilen.push(zeile);
  return zeilen;
}

const y = (vonOben: number) => SEITE.hoehe - vonOben;

function marken(seite: PDFPage) {
  // Falzmarken Form B (105 / 210 mm) und Lochmarke (148,5 mm).
  for (const mm of [105, 148.5, 210]) {
    seite.drawLine({
      start: { x: 5 * MM, y: y(mm * MM) },
      end: { x: (mm === 148.5 ? 10 : 8) * MM, y: y(mm * MM) },
      thickness: 0.4,
      color: GRAU,
    });
  }
}

/**
 * Setzt den Brief und gibt das PDF zurück.
 *
 * Wirft, wenn die Anschrift nicht ins Fenster passt. Ein Brief, dessen
 * letzte Zeile (PLZ und Ort) unter dem Fensterrand verschwindet, kommt
 * nicht an -- und niemand erfährt es.
 */
export async function setzeBrief(d: Briefdaten): Promise<Uint8Array> {
  if (d.empfaenger.length === 0) throw new Error("Der Brief hat keine Anschrift.");
  if (d.empfaenger.length > ANSCHRIFT_MAX_ZEILEN) {
    throw new Error(
      `Die Anschrift hat ${d.empfaenger.length} Zeilen; ins Fenster passen ` +
        `höchstens ${ANSCHRIFT_MAX_ZEILEN}.`,
    );
  }
  if (d.absender.length === 0) throw new Error("Der Brief hat keinen Absender.");

  const pdf = await PDFDocument.create();
  pdf.setTitle(d.betreff);
  pdf.setCreator("STIG Verwaltung");
  const normal = await pdf.embedFont(StandardFonts.Helvetica);
  const fett = await pdf.embedFont(StandardFonts.HelveticaBold);
  const t = (s: string, f: PDFFont = normal) => darstellbar(s, f);

  // --- Zeilen vorbereiten (für die Seitenzählung) --------------------------
  const TEXT_GROESSE = 10;
  const TEXT_ABSTAND = 14;
  const breite = RAND_RECHTS - RAND_LINKS;
  const absaetze = d.text.replace(/\r\n?/g, "\n").split("\n");
  const zeilen: string[] = [];
  for (const a of absaetze) {
    if (a.trim() === "") {
      zeilen.push("");
      continue;
    }
    zeilen.push(...umbreche(t(a), normal, TEXT_GROESSE, breite));
  }
  if (d.unterzeichner) zeilen.push("", "", t(d.unterzeichner));

  const ERSTE_TEXTZEILE = 340;
  const FOLGESEITE_OBEN = 80;
  const LETZTE_ZEILE = SEITE.hoehe - 80;

  // Seiten aufteilen
  const seitenZeilen: string[][] = [[]];
  let oben = ERSTE_TEXTZEILE;
  for (const z of zeilen) {
    if (oben > LETZTE_ZEILE) {
      seitenZeilen.push([]);
      oben = FOLGESEITE_OBEN;
    }
    seitenZeilen[seitenZeilen.length - 1].push(z);
    oben += TEXT_ABSTAND;
  }

  const absenderZeile = t(d.absender.join(" · "));

  seitenZeilen.forEach((inhalt, i) => {
    const seite = pdf.addPage([SEITE.breite, SEITE.hoehe]);
    marken(seite);

    if (i === 0) {
      // Kopf: Absender oben rechts.
      let ko = 52;
      d.absender.forEach((zeile, n) => {
        const f = n === 0 ? fett : normal;
        const g = n === 0 ? 11 : 8.5;
        const s = t(zeile, f);
        seite.drawText(s, {
          x: RAND_RECHTS - f.widthOfTextAtSize(s, g),
          y: y(ko),
          size: g,
          font: f,
          color: n === 0 ? SCHWARZ : GRAU,
        });
        ko += n === 0 ? 14 : 11;
      });

      // Rücksendeangabe, oben in der Vermerkzone. Der Rest der Zone bleibt
      // frei: Dort steht beim Einschreiben der Vermerk der Post.
      const rs = t(d.absender.join(" · "));
      seite.drawText(rs, { x: RAND_LINKS, y: y(138), size: 6.5, font: normal, color: GRAU });
      seite.drawLine({
        start: { x: RAND_LINKS, y: y(139.6) },
        end: { x: RAND_LINKS + normal.widthOfTextAtSize(rs, 6.5), y: y(139.6) },
        thickness: 0.3,
        color: GRAU,
      });

      // Anschrift.
      d.empfaenger.forEach((zeile, n) => {
        seite.drawText(t(zeile), {
          x: RAND_LINKS,
          y: y(ANSCHRIFT_ERSTE_ZEILE + n * ANSCHRIFT_ZEILENABSTAND),
          size: 10,
          font: normal,
        });
      });

      // Datum rechts auf Höhe der ersten Anschriftzeile, außerhalb des Fensters.
      const datum = t(d.datum);
      seite.drawText(datum, {
        x: RAND_RECHTS - normal.widthOfTextAtSize(datum, 10),
        y: y(ANSCHRIFT_ERSTE_ZEILE),
        size: 10,
        font: normal,
      });

      // Betreff.
      umbreche(t(d.betreff, fett), fett, 11, breite).forEach((zeile, n) => {
        seite.drawText(zeile, { x: RAND_LINKS, y: y(300 + n * 14), size: 11, font: fett });
      });
    }

    let o = i === 0 ? ERSTE_TEXTZEILE : FOLGESEITE_OBEN;
    for (const z of inhalt) {
      if (z) seite.drawText(z, { x: RAND_LINKS, y: y(o), size: TEXT_GROESSE, font: normal });
      o += TEXT_ABSTAND;
    }

    // Fußzeile.
    seite.drawText(absenderZeile, { x: RAND_LINKS, y: y(SEITE.hoehe - 40), size: 7, font: normal, color: GRAU });
    const sz = `Seite ${i + 1} von ${seitenZeilen.length}`;
    seite.drawText(sz, {
      x: RAND_RECHTS - normal.widthOfTextAtSize(sz, 7),
      y: y(SEITE.hoehe - 40),
      size: 7,
      font: normal,
      color: GRAU,
    });
  });

  return pdf.save();
}
