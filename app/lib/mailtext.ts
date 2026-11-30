/**
 * Eine Mail so zerlegen, dass man sie lesen kann.
 *
 * WARUM ES DIESE DATEI GIBT (01.12.2026)
 *
 * Der Vorgang "Angebot" mit fünf Nachrichten war auf stig-immobilien.de
 * 10.800 Pixel lang. Gelesen werden wollten davon vielleicht 1.500: Jede
 * Antwort trug den ganzen bisherigen Verlauf als Zitat mit, jede Mail des
 * Fensterbauers seine zwölfzeilige Signatur, und die Umwandlung aus HTML
 * hatte zwischen jede Zeile eine Leerzeile gesetzt -- eine Rechnungsmail
 * bestand aus 39 Zeilen, davon 27 leer.
 *
 * Hier wird nichts gelöscht. Die Nachricht steht unverändert in der
 * Datenbank, und auf der Seite ist alles, was hier abgetrennt wird, mit
 * einem Klick wieder da ("Zitat", "Signatur"). Abgetrennt wird nur, was
 * man beim Lesen eines Verlaufs ohnehin überspringt -- wie in Apple Mail,
 * das Zitate ebenfalls einklappt.
 *
 * VIER REGELN, UND WARUM SIE VORSICHTIG SIND
 *
 *   1. Ein Zitat beginnt an einer Kopfzeile, die Mailprogramme selbst
 *      schreiben ("-----Ursprüngliche Nachricht-----", "Am … schrieb …",
 *      "Von: … Gesendet: …", "On … wrote:"). Alles danach ist der alte
 *      Verlauf -- so antworten Geschäftsmails, oben die Antwort, unten
 *      das Zitat.
 *   2. Zeilen mit ">" gelten nur dann als Zitat, wenn bis zum Ende nichts
 *      anderes mehr kommt. Wer zwischen die zitierten Zeilen antwortet,
 *      hat die Antwort sonst im eingeklappten Teil versteckt.
 *   3. Eine Signatur beginnt hinter der Grußformel und dem Namen. Gruß und
 *      Name bleiben stehen -- wer geschrieben hat, muss man sehen. Erst
 *      ab drei Zeilen Anschrift und Telefon lohnt sich das Einklappen,
 *      und ein "PS" darunter verhindert es ganz.
 *   4. Bleibt vor einem Zitat nichts übrig (eine reine Weiterleitung,
 *      ein leerer Antwortkörper), wird nicht zerlegt. Eine Nachricht, die
 *      auf der Seite leer aussieht, wäre schlimmer als eine lange.
 */

export interface MailTeile {
  /** Was in dieser Nachricht neu geschrieben wurde -- mit Gruß und Namen. */
  text: string;
  /** Anschrift, Telefon, Internet unter dem Namen -- eingeklappt. */
  signatur: string | null;
  /** Der mitgeschickte frühere Verlauf -- eingeklappt. */
  zitat: string | null;
  /** Dateinamen aus einer Zeile "[Anhänge: a.pdf, b.pdf]". */
  anhaenge: string[];
}

// ---------------------------------------------------------------------------
// Erkennungsmuster
// ---------------------------------------------------------------------------

const TRENNER_ORIGINAL =
  /^-{2,}\s*(ursprüngliche nachricht|original message|originalnachricht|original-nachricht)\s*-{2,}$/i;

/** Outlook setzt vor den Kopfblock oft eine Linie aus Unterstrichen. */
const UNTERSTRICHE = /^_{8,}$/;

const KOPF_VON = /^(von|from)\s*:/i;
const KOPF_FOLGE = /^(gesendet|sent|datum|date|an|to|betreff|subject)\s*:/i;

const AM_SCHRIEB_ANFANG = /^am\s.{3,}/i;
const ON_WROTE_ANFANG = /^on\s.{3,}/i;

const ANHANG_ZEILE = /^\[(?:anhänge|anhang|attachments?)\s*:\s*([^\]]*)\]$/i;

/**
 * "Mit freundlichen Grüßen", "Beste Grüße", "MfG", "Best regards" …
 *
 * Am Ende steht ein Vorausblick statt \b: "ß" zählt für \b nicht als
 * Buchstabe, und "Gruß" am Zeilenende wäre sonst nie erkannt worden.
 */
const GRUSS =
  /^((mit\s+)?((freundliche|herzliche|liebe|beste|viele|schöne|sonnige|kollegiale|nette)n?\s+)?(grü(ß|ss)en?|gru(ß|ss))|mfg|lg|vg|hochachtungsvoll|(best|kind|warm)\s+regards|regards|cheers|danke\s+und\s+gru(ß|ss))(?=$|[\s,.!])/i;

/** Zeilen zwischen Gruß und Name: "i. A.", "Im Auftrag", "ppa." … */
const VOLLMACHT = /^(i\.\s?a\.?|im auftrag|i\.\s?v\.?|in vertretung|ppa\.?|p\.\s?p\.?)$/i;

const NACHSATZ = /^(p\.?\s?s\.?|nachtrag)\b/i;

const GERAET =
  /^(von meinem|gesendet von meinem|gesendet mit|sent from my|get outlook for|outlook für)\b/i;

const ANREDE =
  /^(hallo|hi|hey|moin|servus|guten\s+(tag|morgen|abend)|sehr\s+geehrte[rs]?|liebe[rs]?|grüß\s+gott|grüezi|dear|hello|good\s+(morning|afternoon|evening))\b/i;

// ---------------------------------------------------------------------------
// Hilfen
// ---------------------------------------------------------------------------

function leer(z: string): boolean {
  return z.trim() === "";
}

/** Mehrere Leerzeilen werden eine; vorne und hinten keine. */
export function verdichte(zeilen: readonly string[]): string {
  const aus: string[] = [];
  for (const z of zeilen) {
    if (leer(z)) {
      if (aus.length > 0 && aus[aus.length - 1] !== "") aus.push("");
    } else {
      aus.push(z);
    }
  }
  while (aus.length > 0 && aus[aus.length - 1] === "") aus.pop();
  return aus.join("\n");
}

/** Index der ersten Zeile des zitierten Verlaufs, oder -1. */
export function zitatBeginn(zeilen: readonly string[]): number {
  for (let i = 0; i < zeilen.length; i++) {
    const z = zeilen[i].trim();
    if (z === "") continue;

    if (TRENNER_ORIGINAL.test(z)) return i;

    if (UNTERSTRICHE.test(z)) {
      for (let j = i + 1; j < Math.min(zeilen.length, i + 4); j++) {
        if (KOPF_VON.test(zeilen[j].trim())) return i;
      }
    }

    // Outlook ohne Trennlinie: "Von:" und kurz darauf "Gesendet:".
    if (KOPF_VON.test(z)) {
      for (let j = i + 1; j < Math.min(zeilen.length, i + 6); j++) {
        if (KOPF_FOLGE.test(zeilen[j].trim())) return i;
      }
    }

    // "Am 12.11.2026 um 12:39 schrieb Jonas Becker <…>:" -- auch über
    // zwei Zeilen umbrochen. Uhrzeit und Datum sind Pflicht: Erst sie
    // trennen die Kopfzeile eines Mailprogramms von Sätzen wie "Am
    // Dienstag um 10:00 schrieb mir der Mieter:", hinter denen die
    // eigentliche Mitteilung erst kommt.
    if (AM_SCHRIEB_ANFANG.test(z) || ON_WROTE_ANFANG.test(z)) {
      const zwei = `${z} ${zeilen[i + 1]?.trim() ?? ""}`;
      const verb = AM_SCHRIEB_ANFANG.test(z) ? /\bschrieb\b/i : /\bwrote\b/i;
      const fenster = /:\s*$/.test(z) ? z : zwei;
      const datum = /\d{1,2}\.\s?\d{1,2}\.|\b\d{4}\b|\d{1,2}\/\d{1,2}\/\d{2,4}|<[^>\s]+@[^>\s]+>/;
      if (
        verb.test(fenster) &&
        /\d{1,2}:\d{2}/.test(fenster) &&
        datum.test(fenster) &&
        /:\s*$/.test(fenster)
      ) {
        return i;
      }
    }

    // Ein ">"-Block zählt nur, wenn danach nichts Eigenes mehr kommt.
    if (z.startsWith(">")) {
      let nurZitat = true;
      for (let j = i + 1; j < zeilen.length; j++) {
        const w = zeilen[j].trim();
        if (w !== "" && !w.startsWith(">")) {
          nurZitat = false;
          break;
        }
      }
      if (nurZitat) {
        // "Jonas Becker schrieb:" direkt darüber gehört dazu.
        let k = i - 1;
        while (k >= 0 && leer(zeilen[k])) k--;
        if (k >= 0 && /(schrieb|wrote)\b.*:\s*$/i.test(zeilen[k].trim())) return k;
        return i;
      }
    }
  }
  return -1;
}

/**
 * Wo die Signatur beginnt (Index in `zeilen`), oder -1.
 *
 * Gesucht wird die LETZTE Grußformel -- ein "Grüße an Ihre Frau" mitten
 * im Text ist keine. Gruß, eine Vollmachtszeile und der Name bleiben
 * stehen; abgetrennt wird erst, was danach kommt, und nur ab drei
 * Zeilen.
 */
export function signaturBeginn(zeilen: readonly string[]): number {
  // Der klassische Trenner "-- " gilt immer.
  for (let i = 0; i < zeilen.length; i++) {
    if (zeilen[i] === "-- " || zeilen[i] === "--") {
      const rest = zeilen.slice(i + 1).filter((z) => !leer(z));
      return rest.length > 0 ? i : -1;
    }
  }

  let gruss = -1;
  for (let i = zeilen.length - 1; i >= 0; i--) {
    const z = zeilen[i].trim();
    if (z.length > 0 && z.length <= 50 && GRUSS.test(z)) {
      gruss = i;
      break;
    }
  }
  if (gruss < 0) return -1;

  // Name: die nächste nichtleere Zeile, bei "i. A." die übernächste.
  let i = gruss + 1;
  const naechste = (): number => {
    while (i < zeilen.length && leer(zeilen[i])) i++;
    return i < zeilen.length ? i : -1;
  };
  let name = naechste();
  if (name < 0) return -1;
  if (VOLLMACHT.test(zeilen[name].trim())) {
    i = name + 1;
    name = naechste();
    if (name < 0) return -1;
  }

  const rest = zeilen.slice(name + 1);
  const inhalt = rest.filter((z) => !leer(z));
  if (inhalt.length < 3) return -1;
  if (inhalt.some((z) => NACHSATZ.test(z.trim()))) return -1;
  return name + 1;
}

// ---------------------------------------------------------------------------
// Zerlegen
// ---------------------------------------------------------------------------

export function zerlegeMail(roh: string | null | undefined): MailTeile {
  const zeilen = (roh ?? "")
    .replace(/\r\n?/g, "\n")
    .replace(/ /g, " ")
    .split("\n")
    .map((z) => z.replace(/[ \t]+$/, ""));

  // Die Zeile "[Anhänge: …]" ist kein Text, sondern eine Liste.
  const anhaenge: string[] = [];
  const ohneAnhang = zeilen.filter((z) => {
    const m = ANHANG_ZEILE.exec(z.trim());
    if (!m) return true;
    for (const name of m[1].split(",")) {
      const n = name.trim();
      if (n) anhaenge.push(n);
    }
    return false;
  });

  // "Von meinem iPhone gesendet" ist keine Mitteilung.
  const geraet: string[] = [];
  const ohneGeraet = ohneAnhang.filter((z) => {
    if (GERAET.test(z.trim()) && z.trim().length <= 60) {
      geraet.push(z.trim());
      return false;
    }
    return true;
  });

  let haupt = ohneGeraet;
  let zitat: string | null = null;

  const ab = zitatBeginn(ohneGeraet);
  if (ab > 0) {
    const davor = ohneGeraet.slice(0, ab);
    if (davor.some((z) => z.trim().length >= 2)) {
      haupt = davor;
      zitat = verdichte(ohneGeraet.slice(ab)) || null;
    }
  }

  // Die Leerzeilen zuerst verdichten: Die Signaturerkennung zählt Zeilen.
  const dicht = verdichte(haupt).split("\n");
  let signatur: string | null = null;
  const sig = signaturBeginn(dicht);
  let text = dicht;
  if (sig > 0) {
    text = dicht.slice(0, sig);
    const teil = dicht.slice(sig);
    const ohneTrenner = teil[0] === "-- " || teil[0] === "--" ? teil.slice(1) : teil;
    signatur = verdichte(ohneTrenner) || null;
  }
  if (geraet.length > 0) {
    signatur = [signatur, ...geraet].filter(Boolean).join("\n");
  }

  return {
    text: verdichte(text),
    signatur,
    zitat,
    anhaenge,
  };
}

/**
 * Eine Zeile Vorschau, wie in der Liste von Apple Mail -- aber ohne die
 * Anrede. "Guten Tag Herr Hofmann," steht in jeder zweiten Mail und sagt
 * in einer einzigen Zeile nichts; was danach kommt, schon.
 */
export function vorschau(roh: string | null | undefined, max = 160): string {
  const { text } = zerlegeMail(roh);
  const zeilen = text.split("\n").map((z) => z.trim()).filter(Boolean);
  if (zeilen.length > 1 && zeilen[0].length <= 70 && ANREDE.test(zeilen[0])) {
    zeilen.shift();
  }
  const satz = zeilen.join(" ").replace(/\s+/g, " ").trim();
  if (satz.length <= max) return satz;
  const schnitt = satz.slice(0, max);
  const wort = schnitt.lastIndexOf(" ");
  return `${(wort > max * 0.6 ? schnitt.slice(0, wort) : schnitt).replace(/[\s,;:.–-]+$/, "")} …`;
}

/** Zwei Buchstaben für den runden Absenderkreis. */
export function initialen(name: string | null | undefined): string {
  const roh = (name ?? "").trim();
  if (!roh) return "?";
  if (roh.includes("@")) {
    const [lokal, domain = ""] = roh.toLowerCase().split("@");
    const allgemein =
      /^(info|kontakt|contact|office|mail|post|rechnung|rechnungen|buchhaltung|service|team|hallo|hello|noreply|no-reply|verwaltung|anfrage|support)$/;
    const basis = allgemein.test(lokal) ? domain.split(".")[0] : lokal;
    const teile = basis.split(/[.\-_+]+/).filter(Boolean);
    return ((teile[0]?.[0] ?? "") + (teile[1]?.[0] ?? "")).toUpperCase() || "?";
  }
  const fuellwort = /^(gmbh|ag|kg|ug|eg|egbr|gbr|e\.?k\.?|ohg|mbh|co\.?|&|und|dr\.?|prof\.?|herr|frau|von|der|die|das)$/i;
  const woerter = roh
    .split(/\s+/)
    .map((w) => w.replace(/[^\p{L}\p{N}.&-]/gu, ""))
    .filter((w) => w && /^\p{L}/u.test(w) && !fuellwort.test(w));
  if (woerter.length === 0) return roh[0].toUpperCase();
  const erstes = woerter[0][0];
  const letztes = woerter.length > 1 ? woerter[woerter.length - 1][0] : "";
  return (erstes + letztes).toUpperCase();
}
