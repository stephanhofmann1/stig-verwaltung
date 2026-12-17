import { monatsbetrag } from "./monatsbetrag";

/**
 * Regeln der Zimmerbuchung, ohne Datenbank und ohne Uhr (db/051).
 *
 * Alles, was hier falsch wäre, kostet Geld oder öffnet die Haustür zu früh.
 * Deshalb reine Funktionen mit Tests (tests/zimmerbuchung.test.ts).
 */

/** So lange ist ein Zimmer reserviert, wenn die Verwaltung nichts anderes wählt. */
export const FRIST_STUNDEN = 48;
/** Zahlungsziel vor dem Einzug (Stephan, 17.12.2026: "1 Woche vor Einzug"). */
export const ZAHLUNG_TAGE_VORHER = 7;
export const KAUTION_RATEN = 3;
export const WIDERRUF_TAGE = 14;

const TAG = 86_400_000;
const utc = (iso: string) => new Date(iso.slice(0, 10) + "T00:00:00Z");
export const plusTage = (iso: string, n: number) =>
  new Date(utc(iso).getTime() + n * TAG).toISOString().slice(0, 10);
const cent = (n: number) => Math.round(n * 100) / 100;

/**
 * Bis wann gezahlt werden soll: eine Woche vor Einzug. Wer kurz vorher
 * unterschreibt, bekommt trotzdem drei Tage, aber nie länger als bis zum Einzug.
 */
export function zahlbarBis(beginn: string, unterschrieben: string): string {
  const ziel = plusTage(beginn, -ZAHLUNG_TAGE_VORHER);
  const frueh = plusTage(unterschrieben, 3);
  const tag = ziel > frueh ? ziel : frueh;
  return tag < beginn ? tag : beginn;
}

export interface Erstzahlung {
  /** Miete für den ersten Monat, bei Einzug mittendrin nach Tagen. */
  miete: number;
  /** Erste von drei Kautionsraten, auf Cent aufgerundet. */
  rate: number;
  summe: number;
  monat: string;
  anteilig: boolean;
}

/** Was vor dem Einzug auf dem Konto sein muss. Gleiche Rechnung wie die Sollstellung. */
export function erstzahlung(b: {
  beginn: string;
  kaltmiete: number | string;
  nebenkosten: number | string;
  kaution: number | string;
}): Erstzahlung {
  const beginn = utc(b.beginn);
  const erster = new Date(Date.UTC(beginn.getUTCFullYear(), beginn.getUTCMonth(), 1));
  const m = monatsbetrag(erster, beginn, null, cent(Number(b.kaltmiete) + Number(b.nebenkosten)));
  const rate = Math.ceil(cent((Number(b.kaution) * 100) / KAUTION_RATEN)) / 100;
  return {
    miete: m.betrag,
    rate,
    summe: cent(m.betrag + rate),
    monat: erster.toISOString().slice(0, 10),
    anteilig: m.anteilig,
  };
}

const flach = (s: string | null | undefined) =>
  (s ?? "")
    .toUpperCase()
    .replace(/Ä/g, "AE").replace(/Ö/g, "OE").replace(/Ü/g, "UE").replace(/ß/g, "SS")
    .normalize("NFD")
    .replace(/[^A-Z0-9 ]/g, " ");
const dicht = (s: string | null | undefined) => flach(s).replace(/ /g, "");

export interface Eingang {
  id: string;
  betrag: number | string;
  absender: string | null;
  verwendungszweck: string | null;
}

export interface Zahlungsbild {
  /** Summe der Eingänge, die die Referenz tragen. */
  sicher: number;
  /** Davon ausdrücklich als Kaution überwiesen: Buchungen, die keine Miete sind. */
  kaution: string[];
  bezahlt: boolean;
  /** Ohne Referenz, aber Name und Betrag passen. Das bestätigt ein Mensch. */
  vermutet: Eingang[];
}

/**
 * Welche Eingänge gehören zu dieser Buchung?
 *
 * Automatisch zählt nur, was die Referenz trägt. Name und Betrag allein
 * reichen nicht: Zwei Zimmer kosten dasselbe, und Eltern zahlen unter anderem
 * Namen. Solche Treffer werden nur vorgeschlagen, sonst ginge die Tür für
 * jemanden auf, der nicht gezahlt hat.
 */
export function pruefeZahlungen(
  b: { referenz: string; name: string; soll: Erstzahlung; kaution: number | string },
  eingaenge: Eingang[],
): Zahlungsbild {
  const ref = dicht(b.referenz);
  const teile = flach(b.name).split(/\s+/).filter((t) => t.length >= 3);
  const passend = [
    b.soll.miete, b.soll.rate, b.soll.summe,
    Number(b.kaution), cent(b.soll.miete + Number(b.kaution)),
  ];
  let sicher = 0;
  const kaution: string[] = [];
  const vermutet: Eingang[] = [];
  for (const e of eingaenge) {
    const betrag = Number(e.betrag);
    if (!(betrag > 0)) continue;
    const zweck = dicht(e.verwendungszweck);
    if (zweck.includes(ref)) {
      sicher = cent(sicher + betrag);
      if (/KAUTION|DEPOSIT/.test(zweck) && !/MIETE|RENT/.test(zweck)) kaution.push(e.id);
      continue;
    }
    const woerter = `${flach(e.absender)} ${flach(e.verwendungszweck)}`.split(/\s+/);
    if (
      teile.some((t) => woerter.includes(t)) &&
      passend.some((p) => p > 0 && Math.abs(p - betrag) < 0.005)
    ) {
      vermutet.push(e);
    }
  }
  return { sicher, kaution, bezahlt: sicher >= b.soll.summe - 0.005, vermutet };
}

/** Letzter Tag, an dem widerrufen werden kann. */
export const widerrufBis = (unterschriebenTag: string) => plusTage(unterschriebenTag, WIDERRUF_TAGE);

/**
 * Name, wie er im Vertrag stehen soll. Die Vertragsschrift kennt nur
 * lateinische Buchstaben; alles andere käme als Fragezeichen heraus.
 */
export function pruefeName(roh: string): string | null {
  const n = roh.normalize("NFC").replace(/\s+/g, " ").trim();
  return n.length >= 4 && n.length <= 120 && n.includes(" ") && /^[\p{Script=Latin}\p{M}' .’-]+$/u.test(n)
    ? n
    : null;
}

export function pruefeText(roh: string, min: number, max: number): string | null {
  const n = roh.normalize("NFC").replace(/\s+/g, " ").trim();
  return n.length >= min && n.length <= max && !/[<>]/.test(n) ? n : null;
}

/** Volljährig am Tag des Mietbeginns, und ein Datum, das es gibt. */
export function pruefeGeburtsdatum(roh: string, beginn: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(roh)) return null;
  const d = utc(roh);
  if (Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== roh || roh < "1915-01-01") return null;
  const achtzehn = `${Number(roh.slice(0, 4)) + 18}${roh.slice(4)}`;
  return achtzehn <= beginn ? roh : null;
}

/** Telefonnummer als +49…; ohne Vorwahl gilt Deutschland. Null, wenn unbrauchbar. */
export function pruefeTelefon(roh: string): string | null {
  let n = roh.replace(/\(0\)/g, "").replace(/[^\d+]/g, "");
  if (n.startsWith("00")) n = "+" + n.slice(2);
  else if (n.startsWith("0")) n = "+49" + n.slice(1);
  return /^\+[1-9]\d{7,14}$/.test(n) ? n : null;
}

/** GiroCode (EPC069-12): Banking-App scannt, Überweisung ist ausgefüllt. */
export function girocode(z: { name: string; iban: string; bic: string; betrag: number; zweck: string }): string {
  return [
    "BCD", "002", "1", "SCT", z.bic, z.name.slice(0, 70), z.iban.replace(/\s/g, ""),
    `EUR${z.betrag.toFixed(2)}`, "", "", z.zweck.slice(0, 140),
  ].join("\n");
}

/** "2027-01-01" → "Januar 2027". Monat und Jahr liest der Kontoabgleich (lib/zuordnung.ts). */
export function monatsname(iso: string, sprache: "de" | "en" = "de"): string {
  return utc(iso).toLocaleDateString(sprache === "en" ? "en-GB" : "de-DE", {
    month: "long", year: "numeric", timeZone: "UTC",
  });
}
