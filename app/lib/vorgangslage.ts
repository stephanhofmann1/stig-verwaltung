import type { VorgangStatus } from "./typen";

/**
 * Ein Satz, der sagt, wie es um einen Vorgang steht -- und was jetzt dran ist.
 *
 * WARUM (01.12.2026)
 *
 * Die Akte erklaerte ihren Zustand bisher an vier Stellen und in vier
 * Kaesten: "heikel -- nicht automatisch beantworten" im Kopf, "Kein Entwurf
 * -- und das ist der Grund" bei den Schaltern, "Ohne Antwort geschlossen"
 * darunter und "Markiert als heikel" noch einmal ganz unten. Wer wissen
 * wollte, ob er etwas tun muss, musste alle vier finden und zusammensetzen.
 *
 * Jetzt steht unter dem Titel ein einziger Satz, und zwar der, der zaehlt.
 * Die Reihenfolge der Faelle unten ist die Prioritaet: Ein Entwurf, der
 * auf Freigabe wartet, schlaegt alles andere, weil er die einzige Arbeit
 * ist, die mit einem Klick erledigt ist.
 *
 * Rein: kein Datum von der Uhr, keine Datenbank. "Heute" kommt herein.
 */

export type LageArt =
  /** Ein Entwurf wartet auf Freigabe. */
  | "entscheiden"
  /** Jemand muss etwas tun -- selbst antworten, einen Grund lesen. */
  | "handeln"
  /** Die andere Seite ist dran. */
  | "warten"
  /** Abgeschlossen. */
  | "erledigt"
  /** Nichts Dringendes. */
  | "still";

export interface Lage {
  art: LageArt;
  titel: string;
  text: string | null;
}

export interface LageEingabe {
  status: VorgangStatus;
  heikel: boolean;
  offeneEntwuerfe: number;
  /** Wie der Kontakt angezeigt wird, oder null. */
  kontakt: string | null;
  /** Die juengste Nachricht, die kein Entwurf ist. */
  letzte: { richtung: "ein" | "aus"; tag: string } | null;
  ohneAntwortGrund: string | null;
  keinEntwurfGrund: string | null;
  /** Kann hier ein Entwurf nachgezogen werden (entwurfNachziehbar)? */
  nachziehbar: boolean;
  /** "JJJJ-MM-TT" in Deutschland. */
  heute: string;
}

function tage(von: string, bis: string): number {
  const a = Date.UTC(+von.slice(0, 4), +von.slice(5, 7) - 1, +von.slice(8, 10));
  const b = Date.UTC(+bis.slice(0, 4), +bis.slice(5, 7) - 1, +bis.slice(8, 10));
  return Math.round((b - a) / 86_400_000);
}

/** "heute", "gestern", "vor 12 Tagen". */
export function vorTagen(tag: string, heute: string): string {
  const n = tage(tag, heute);
  if (n <= 0) return "heute";
  if (n === 1) return "gestern";
  return `vor ${n} Tagen`;
}

export function lageDesVorgangs(e: LageEingabe): Lage {
  const wer = e.kontakt?.trim() || null;

  if (e.status === "erledigt") {
    const grund = e.ohneAntwortGrund?.trim();
    if (grund) return { art: "erledigt", titel: "Ohne Antwort geschlossen", text: grund };
    // Wer per Statusschalter schliesst, verwirft einen offenen Entwurf
    // nicht (das tut nur "ohne Antwort schliessen"). Er steht dann noch
    // oben in der Akte -- die Lage sagt, was mit ihm zu tun ist.
    return {
      art: "erledigt",
      titel: "Erledigt",
      text:
        e.offeneEntwuerfe > 0
          ? "Ein Entwurf liegt noch – senden oder verwerfen."
          : null,
    };
  }

  if (e.offeneEntwuerfe > 0) {
    return {
      art: "entscheiden",
      titel:
        e.offeneEntwuerfe === 1
          ? "Antwort liegt bereit"
          : `${e.offeneEntwuerfe} Antworten liegen bereit`,
      text: wer
        ? `Entwurf an ${wer} prüfen und senden.`
        : "Entwurf prüfen und senden.",
    };
  }

  if (e.status === "wartet") {
    return {
      art: "warten",
      titel: wer ? `Wartet auf ${wer}` : "Wartet auf Antwort",
      text:
        e.letzte?.richtung === "aus"
          ? `Unsere letzte Nachricht ging ${vorTagen(e.letzte.tag, e.heute)} hinaus.`
          : null,
    };
  }

  // Ab hier: offen, kein Entwurf.
  if (e.heikel) {
    return {
      art: "handeln",
      titel: "Selbst beantworten",
      text:
        "Heikel – hier schreibt die KI bewusst nichts vor. Antworte selbst " +
        "und setze den Vorgang danach auf „Wartet“ oder „Erledigt“.",
    };
  }

  if (e.keinEntwurfGrund?.trim()) {
    return { art: "handeln", titel: "Kein Entwurf", text: e.keinEntwurfGrund.trim() };
  }

  if (!e.letzte) {
    return {
      art: "still",
      titel: "Noch keine Nachricht",
      text: "Der Vorgang ist angelegt, es ist noch nichts ein- oder ausgegangen.",
    };
  }

  if (e.letzte.richtung === "ein") {
    return {
      art: "handeln",
      titel: wer ? `Neue Nachricht von ${wer}` : "Neue Nachricht",
      text: e.nachziehbar
        ? "Noch keine Antwort vorbereitet – die KI kann einen Entwurf schreiben."
        : "Noch nicht beantwortet.",
    };
  }

  return {
    art: "still",
    titel: "Beantwortet",
    text: "Ist jetzt die andere Seite dran, setze den Vorgang auf „Wartet“.",
  };
}

/**
 * Wie eine Frist dasteht -- und ob sie draengt.
 *
 * `text` ist die Pille im Kopf ("Frist 05.12. – in 4 Tagen"), `rest` der
 * Zusatz unter dem Datum in den Angaben ("in 4 Tagen"); dort steht das
 * Datum schon daneben.
 */
export function fristAngabe(
  frist: string,
  heute: string,
): { text: string; rest: string; draengt: boolean; vorbei: boolean } {
  const n = tage(heute, frist);
  const datum = `${frist.slice(8, 10)}.${frist.slice(5, 7)}.`;
  if (n < 0) {
    const rest = `seit ${-n === 1 ? "gestern" : `${-n} Tagen`} vorbei`;
    return { text: `Frist ${datum} – ${rest}`, rest, draengt: true, vorbei: true };
  }
  if (n === 0) return { text: "Frist heute", rest: "heute", draengt: true, vorbei: false };
  if (n === 1) return { text: "Frist morgen", rest: "morgen", draengt: true, vorbei: false };
  const rest = `in ${n} Tagen`;
  if (n <= 14) return { text: `Frist ${datum} – ${rest}`, rest, draengt: true, vorbei: false };
  const jahr = frist.slice(0, 4) !== heute.slice(0, 4) ? frist.slice(0, 4) : "";
  return { text: `Frist ${datum}${jahr}`, rest, draengt: false, vorbei: false };
}
