/**
 * Was der Assistent auf Auftrag tun darf (09.12.2026).
 *
 * WARUM ES DIESE DATEI GIBT
 *
 * Bis zum 09.12.2026 las der Assistent nur und schlug Vorgänge als Karte
 * vor. Stephan am 09.12.2026: Die KI soll Aufträge annehmen -- Mail,
 * Brief, Frist -- und ihm alles zur Freigabe vorlegen. Ziel ist, dass die
 * Verwaltung aus dem Portal heraus läuft und sich übergeben lässt.
 *
 * DIE GRENZE BLEIBT, WO SIE IST
 *
 * Hier entstehen Vorgänge, Entwürfe, Briefentwürfe und Fristen. Nichts
 * davon verlässt das Haus:
 *   - Eine Mail geht erst raus, wenn in der Akte jemand auf Senden klickt.
 *   - Ein Brief steht im Postausgang und braucht Probelauf und Klick.
 *   - Es wird kein Geld bewegt.
 * Diese Datei importiert deshalb keinen Versandweg. Ein Test liest die
 * Quelle und hält das fest (tests/assistent-handlungen.test.ts).
 *
 * DIESELBEN WEGE WIE DIE OBERFLÄCHE
 *
 * Jede Handlung geht über die Funktion, die auch ein Klick auslöst --
 * legeVorgangAn, bearbeiteVorgang, erzeugeNeuMitAnweisung, ausEntwurf.
 * Damit gelten Zeilensicherheit, Sperren, Dauerweisungen, Fassungen und
 * Protokoll genauso wie bei der Arbeit von Hand. Eigenes SQL gibt es nur
 * dort, wo die Oberfläche keine Funktion hat (Frist, Anschrift am Kontakt,
 * Entwurf in einem Vorgang ohne Eingang).
 *
 * WER HANDELN DARF
 *
 * Nur die Verwaltung (rolle "verwalter"). Wer nur lesen darf, kann den
 * Assistenten fragen, aber nichts anlegen lassen. In einer Antwort
 * entstehen höchstens HOECHSTENS_HANDLUNGEN Dinge, und derselbe Auftrag
 * zweimal hintereinander legt nichts doppelt an.
 *
 * Heikle Vorgänge (Mahnwesen, Behörde, gesperrt) bekommen vom Assistenten
 * keinen Text -- dieselbe Regel wie beim Agenten und im Fenster "Neuer
 * Vorgang". Den Vorgang anlegen und eine Frist eintragen darf er dort.
 */

import { one, tx } from "./db";
import { HEIKLE_KATEGORIEN } from "./typen";
import { HINWEIS_OHNE_EMPFAENGER } from "./kontaktdaten";
import {
  findeKontakt,
  ladeAuswahl,
  legeVorgangAn,
  normalisiere,
} from "./vorgangsvorschlag";
import { bearbeiteVorgang, erzeugeNeuMitAnweisung, gewaehltesModell } from "./agent";
import { anschriftZeilen, ausEntwurf, pruefeAnschrift } from "./briefe";

// ---------------------------------------------------------------------------
// Rahmen eines Gesprächs
// ---------------------------------------------------------------------------

export type Aktionsart = "vorgang" | "entwurf" | "brief" | "frist";

/** Was angelegt wurde -- als Karte unter der Antwort des Assistenten. */
export interface Aktion {
  art: Aktionsart;
  titel: string;
  hinweis: string;
  /** Pfad innerhalb der Verwaltung, z. B. /vorgang/ID oder /briefe. */
  link: string;
}

export interface Handlungskontext {
  /** Wer im Gespräch sitzt; steht im Protokoll jeder Handlung. */
  wer: string;
  /** Nur die Verwaltung handelt. */
  darfHandeln: boolean;
  /** Was in dieser Antwort angelegt wurde. */
  aktionen: Aktion[];
  /** Schon ausgeführte Aufträge dieser Antwort, Schlüssel: Werkzeug + Eingabe. */
  erledigt: Map<string, unknown>;
}

/** Höchstens so viele Dinge entstehen in einer Antwort. */
export const HOECHSTENS_HANDLUNGEN = 5;

/** Die Werkzeuge, die etwas anlegen. Alle anderen lesen nur. */
export const SCHREIBENDE_WERKZEUGE = [
  "vorgang_anlegen",
  "antwort_entwerfen",
  "brief_entwerfen",
  "frist_anlegen",
] as const;
export type SchreibendesWerkzeug = (typeof SCHREIBENDE_WERKZEUGE)[number];

export function istSchreibend(name: string): name is SchreibendesWerkzeug {
  return (SCHREIBENDE_WERKZEUGE as readonly string[]).includes(name);
}

export function neuerKontext(wer: string, darfHandeln: boolean): Handlungskontext {
  return { wer: wer.trim() || "Verwaltung", darfHandeln, aktionen: [], erledigt: new Map() };
}

/** Darf jetzt gehandelt werden? null = ja, sonst der Satz, warum nicht. */
export function handlungGesperrt(k: Handlungskontext | undefined): string | null {
  if (!k || !k.darfHandeln) {
    return (
      "Mit diesem Zugang kann ich nur nachschlagen. Anlegen lassen kann " +
      "mich nur die Verwaltung."
    );
  }
  if (k.aktionen.length >= HOECHSTENS_HANDLUNGEN) {
    return (
      `In einer Antwort lege ich höchstens ${HOECHSTENS_HANDLUNGEN} Dinge an. ` +
      "Sag mir, womit ich weitermachen soll."
    );
  }
  return null;
}

/** So steht es im Protokoll: wer, und dass der Assistent es ausgeführt hat. */
export function werMitAssistent(k: Handlungskontext): string {
  return `${k.wer} (Assistent)`;
}

export type Ausfuehrer = (
  name: SchreibendesWerkzeug,
  eingabe: Record<string, unknown>,
  k: Handlungskontext,
) => Promise<unknown>;

/**
 * Der Rahmen um jede Handlung: Recht, Obergrenze, keine Doppelung.
 *
 * Das Modell wiederholt einen Aufruf manchmal, etwa wenn es die Antwort
 * des ersten nicht abwartet oder neu ansetzt. Derselbe Auftrag mit
 * derselben Eingabe bekommt dann das Ergebnis des ersten zurück, statt
 * einen zweiten Vorgang anzulegen.
 */
export async function imRahmen(
  name: SchreibendesWerkzeug,
  eingabe: Record<string, unknown>,
  k: Handlungskontext | undefined,
  ausfuehren: Ausfuehrer,
): Promise<unknown> {
  const gesperrt = handlungGesperrt(k);
  if (gesperrt) return { fehler: gesperrt };
  const schluessel = `${name}:${stabil(eingabe)}`;
  if (k!.erledigt.has(schluessel)) {
    return {
      schon_erledigt: true,
      ergebnis: k!.erledigt.get(schluessel),
      hinweis: "Diesen Auftrag habe ich in dieser Antwort schon ausgeführt.",
    };
  }
  const ergebnis = await ausfuehren(name, eingabe, k!);
  k!.erledigt.set(schluessel, ergebnis);
  return ergebnis;
}

/** JSON mit sortierten Schlüsseln -- dieselbe Eingabe ergibt denselben Text. */
function stabil(w: unknown): string {
  if (Array.isArray(w)) return `[${w.map(stabil).join(",")}]`;
  if (w && typeof w === "object") {
    return `{${Object.keys(w as Record<string, unknown>)
      .sort()
      .map((s) => `${JSON.stringify(s)}:${stabil((w as Record<string, unknown>)[s])}`)
      .join(",")}}`;
  }
  return JSON.stringify(w ?? null);
}

/** Die vier Handlungen, ausgeführt im Rahmen. */
export function fuehreHandlungAus(
  name: SchreibendesWerkzeug,
  eingabe: Record<string, unknown>,
  k: Handlungskontext | undefined,
): Promise<unknown> {
  return imRahmen(name, eingabe, k, (n, e, kk) => {
    switch (n) {
      case "vorgang_anlegen":
        return vorgangAnlegen(e, kk);
      case "antwort_entwerfen":
        return antwortEntwerfen(e, kk);
      case "brief_entwerfen":
        return briefEntwerfen(e, kk);
      case "frist_anlegen":
        return fristAnlegen(e, kk);
      default: {
        const unbekannt: never = n;
        return Promise.resolve({ fehler: `Unbekannte Handlung: ${String(unbekannt)}` });
      }
    }
  });
}

// ---------------------------------------------------------------------------
// Kleine Helfer
// ---------------------------------------------------------------------------

const text = (w: unknown, max: number) => (typeof w === "string" ? w.trim().slice(0, max) : "");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATUM = /^\d{4}-\d{2}-\d{2}$/;

const ABSENDER = () => process.env.ABSENDER_EMAIL || "verwaltung@stig-immobilien.de";
const ABSENDER_NAME = () => process.env.ABSENDER_NAME || "STIG Immobilien";

function nummerAus(w: unknown): number | null {
  const n = typeof w === "string" ? Number(w.replace(/^v-?/i, "")) : Number(w);
  return Number.isInteger(n) && n > 0 ? n : null;
}

/** "2026-12-24" -> "24.12.2026" */
export function deutschesDatum(iso: string): string {
  const [j, m, t] = iso.split("-");
  return `${t}.${m}.${j}`;
}

/**
 * Prüft ein Fristdatum. Die Frist muss ein echtes Datum sein und darf
 * nicht in der Vergangenheit liegen -- ein Datum von gestern ist fast
 * immer ein Rechenfehler ("nächsten Freitag" im falschen Jahr), und eine
 * Frist, die beim Eintragen schon abgelaufen ist, hilft niemandem.
 */
export function pruefeFristdatum(roh: string, heute: Date = new Date()): string | null {
  if (!DATUM.test(roh) || Number.isNaN(Date.parse(roh))) {
    return "Das Datum braucht die Form JJJJ-MM-TT.";
  }
  const [j, m, t] = roh.split("-").map(Number);
  const d = new Date(Date.UTC(j, m - 1, t));
  if (d.getUTCFullYear() !== j || d.getUTCMonth() !== m - 1 || d.getUTCDate() !== t) {
    return "Dieses Datum gibt es nicht.";
  }
  const heuteIso = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Berlin" }).format(heute);
  if (roh < heuteIso) return `Der ${deutschesDatum(roh)} liegt in der Vergangenheit.`;
  return null;
}

// ---------------------------------------------------------------------------
// Vorgang anlegen
// ---------------------------------------------------------------------------

async function referenzVon(id: string): Promise<string> {
  const r = await one<{ referenz: string | null; nummer: string }>(
    `SELECT referenz, nummer::text FROM vorgang WHERE id = $1`,
    [id],
  );
  return r?.referenz ?? `Vorgang ${r?.nummer ?? ""}`.trim();
}

export async function vorgangAnlegen(
  eingabe: Record<string, unknown>,
  k: Handlungskontext,
): Promise<unknown> {
  const entwurf = normalisiere(eingabe, await ladeAuswahl(), { vonKi: true });
  if (!entwurf.betreff) return { fehler: "Ein Vorgang braucht einen Betreff." };

  const kontakt = await findeKontakt(entwurf.kontakt_name, entwurf.kontakt_email).catch(
    () => null,
  );
  if (kontakt) {
    entwurf.kontakt_id = kontakt.id;
    entwurf.kontakt_name = kontakt.anzeigename;
    if (!entwurf.kontakt_email && kontakt.email) entwurf.kontakt_email = kontakt.email;
  }

  const r = await legeVorgangAn(entwurf, {
    wer: werMitAssistent(k),
    mitKi: true,
    modell: gewaehltesModell(),
  });
  if (!r.ok) return { fehler: r.fehler };

  const referenz = await referenzVon(r.id);
  const heikel = HEIKLE_KATEGORIEN.includes(entwurf.kategorie);
  const hinweis = r.entwurf
    ? entwurf.kontakt_email
      ? "Die erste Nachricht wartet als Entwurf auf deine Freigabe."
      : "Der Entwurf hat noch keinen Empfänger – Adresse nachtragen oder als Brief verschicken."
    : heikel
      ? "Als heikel markiert – das Schreiben formulierst du selbst."
      : "Ohne Nachricht angelegt.";

  k.aktionen.push({
    art: "vorgang",
    titel: `${referenz} angelegt: ${entwurf.betreff}`,
    hinweis,
    link: `/vorgang/${r.id}`,
  });
  return {
    ok: true,
    vorgang: referenz,
    nummer: r.nummer,
    link: `/vorgang/${r.id}`,
    entwurf_angelegt: r.entwurf,
    kontakt_im_bestand: Boolean(kontakt),
    heikel,
    hinweis,
  };
}

// ---------------------------------------------------------------------------
// Antwort entwerfen
// ---------------------------------------------------------------------------

/** Was über einen Vorgang bekannt sein muss, um zu entscheiden, wie geantwortet wird. */
export interface Antwortlage {
  heikel: boolean;
  kategorie: string;
  status: string;
  ohne_antwort_grund: string | null;
  hat_eingang: boolean;
  /** Der jüngste offene Entwurf, falls einer da ist. */
  entwurf_id: string | null;
}

export type AntwortWeg =
  | { weg: "neu_fassen"; nachricht_id: string }
  | { weg: "agent" }
  | { weg: "selbst_schreiben" }
  | { weg: "nein"; grund: string };

/**
 * Wie eine Antwort entsteht -- als reine Entscheidung, damit sie ohne
 * Datenbank prüfbar ist.
 *
 *   neu_fassen        Es liegt ein Entwurf: Er wird mit dem Auftrag neu
 *                     gefasst, wie "Was soll anders werden?" in der Akte.
 *                     Die alte Fassung bleibt in der Historie.
 *   agent             Es gibt eine eingegangene Nachricht und noch keinen
 *                     Entwurf: Der Agent schreibt wie nachts, mit allen
 *                     Dauerweisungen; der Auftrag wird danach eingearbeitet.
 *   selbst_schreiben  Kein Eingang (Vorgang aus dem Portal): Der Text des
 *                     Assistenten wird der Entwurf.
 */
export function antwortWeg(v: Antwortlage, auftrag: string, eigenerText: string): AntwortWeg {
  if (v.heikel || (HEIKLE_KATEGORIEN as string[]).includes(v.kategorie)) {
    return {
      weg: "nein",
      grund:
        "Das ist ein heikler Vorgang (Mahnwesen, Behörde oder gesperrt). Dort " +
        "formuliere ich nichts vor – das Schreiben setzt du selbst auf.",
    };
  }
  if (v.kategorie === "werbung") {
    return { weg: "nein", grund: "Der Vorgang ist als Werbung eingeordnet." };
  }
  if ((v.ohne_antwort_grund ?? "").trim()) {
    return {
      weg: "nein",
      grund: `Für diesen Vorgang ist vermerkt, dass nicht geantwortet wird: „${v.ohne_antwort_grund!.trim()}“.`,
    };
  }
  if (v.status === "erledigt") {
    return {
      weg: "nein",
      grund: "Der Vorgang ist erledigt. Öffne ihn in der Akte wieder, dann entwerfe ich die Antwort.",
    };
  }
  if (v.entwurf_id) {
    return auftrag
      ? { weg: "neu_fassen", nachricht_id: v.entwurf_id }
      : {
          weg: "nein",
          grund: "Im Vorgang liegt schon ein Entwurf. Sag mir, was daran anders werden soll.",
        };
  }
  if (v.hat_eingang) return { weg: "agent" };
  if (eigenerText) return { weg: "selbst_schreiben" };
  return {
    weg: "nein",
    grund:
      "Der Vorgang hat noch keine eingegangene Nachricht. Gib mir den Text " +
      "oder sag, was drinstehen soll, dann schreibe ich den Entwurf.",
  };
}

interface Vorgangszeile extends Antwortlage {
  id: string;
  referenz: string | null;
  betreff: string;
  kontakt_id: string | null;
  kontakt_name: string | null;
  kontakt_anschrift: string | null;
  kontakt_email: string | null;
}

async function ladeVorgang(nummer: number): Promise<Vorgangszeile | null> {
  return one<Vorgangszeile>(
    `SELECT v.id, v.referenz, v.betreff, v.kategorie, v.status, v.heikel,
            v.ohne_antwort_grund, v.kontakt_id,
            k.anzeigename AS kontakt_name, k.anschrift AS kontakt_anschrift,
            (SELECT ke.email FROM kontakt_email ke
              WHERE ke.kontakt_id = v.kontakt_id
              ORDER BY ke.ist_primaer DESC LIMIT 1) AS kontakt_email,
            EXISTS (SELECT 1 FROM nachricht n
                     WHERE n.vorgang_id = v.id AND n.richtung = 'ein') AS hat_eingang,
            (SELECT n.id FROM nachricht n
              WHERE n.vorgang_id = v.id AND n.richtung = 'aus' AND n.status = 'entwurf'
              ORDER BY n.angelegt_am DESC LIMIT 1) AS entwurf_id
       FROM vorgang v
       LEFT JOIN kontakt k ON k.id = v.kontakt_id
      WHERE v.nummer = $1`,
    [nummer],
  );
}

export async function antwortEntwerfen(
  eingabe: Record<string, unknown>,
  k: Handlungskontext,
): Promise<unknown> {
  const nummer = nummerAus(eingabe.vorgang_nummer);
  if (!nummer) return { fehler: "Welcher Vorgang? Die Nummer fehlt." };
  const auftrag = text(eingabe.auftrag, 2000);
  const eigenerText = text(eingabe.text, 6000);

  const v = await ladeVorgang(nummer);
  if (!v) return { fehler: `Vorgang ${nummer} gibt es nicht.` };
  const referenz = v.referenz ?? `Vorgang ${nummer}`;
  const link = `/vorgang/${v.id}`;
  const wer = werMitAssistent(k);

  const weg = antwortWeg(v, auftrag, eigenerText);
  switch (weg.weg) {
    case "nein":
      return { fehler: weg.grund };

    case "neu_fassen": {
      const r = await erzeugeNeuMitAnweisung({ nachrichtId: weg.nachricht_id, anweisung: auftrag, wer });
      if (!r || !r.ok) {
        return { fehler: r?.fehler ?? "Der Entwurf ließ sich nicht neu fassen." };
      }
      k.aktionen.push({
        art: "entwurf",
        titel: `Entwurf in ${referenz} neu gefasst`,
        hinweis: "Wartet auf deine Freigabe. Die vorige Fassung bleibt in der Akte.",
        link,
      });
      return { ok: true, vorgang: referenz, link, entwurf: r.koerper_text.slice(0, 1500) };
    }

    case "agent": {
      const r = await bearbeiteVorgang(v.id);
      if (!r || !r.entwurf || !r.nachricht_id) {
        return { fehler: r?.grund ?? "Es ist kein Entwurf entstanden." };
      }
      let textJetzt: string | null = null;
      let hinweis = "Wartet auf deine Freigabe.";
      if (auftrag) {
        const n = await erzeugeNeuMitAnweisung({ nachrichtId: r.nachricht_id, anweisung: auftrag, wer });
        if (n?.ok) {
          textJetzt = n.koerper_text;
        } else {
          hinweis =
            "Der Entwurf steht, deinen Auftrag konnte ich aber nicht einarbeiten – " +
            "in der Akte unter „Was soll anders werden?“ nachholen.";
        }
      }
      k.aktionen.push({ art: "entwurf", titel: `Antwort in ${referenz} entworfen`, hinweis, link });
      return { ok: true, vorgang: referenz, link, entwurf: textJetzt?.slice(0, 1500) ?? null, hinweis };
    }

    case "selbst_schreiben": {
      const an = v.kontakt_email ? [v.kontakt_email] : [];
      const notiz =
        "Vom Assistenten auf Auftrag geschrieben." + (an.length === 0 ? ` ${HINWEIS_OHNE_EMPFAENGER}` : "");
      // Entwurf, Protokoll und Zeitstempel in einer Transaktion: Ein
      // Entwurf ohne Eintrag im Protokoll wäre einer, den niemand erklären kann.
      const angelegt = await tx(async (c) => {
        const n = await c.query<{ id: string }>(
          `INSERT INTO nachricht
             (vorgang_id, richtung, status, von_email, von_name, an_emails,
              betreff, koerper_text, verfasst_von, agent_notiz,
              entwurf_quelle, entwurf_modell)
           VALUES ($1, 'aus', 'entwurf', $2, $3, $4, $5, $6, 'agent', $7, 'modell', $8)
           RETURNING id`,
          [v.id, ABSENDER(), ABSENDER_NAME(), an, v.betreff, eigenerText, notiz, gewaehltesModell()],
        );
        const id = n.rows[0]?.id;
        if (!id) return false;
        await c.query(
          `INSERT INTO protokoll (vorgang_id, nachricht_id, ereignis, details)
           VALUES ($1, $2, 'entwurf_erstellt', $3::jsonb)`,
          [v.id, id, JSON.stringify({ verfasst_von: "agent", wer, assistent: true })],
        );
        await c.query(`UPDATE vorgang SET geaendert_am = now() WHERE id = $1`, [v.id]);
        return true;
      });
      if (!angelegt) return { fehler: "Der Entwurf ließ sich nicht anlegen." };
      const hinweis = an.length
        ? "Wartet auf deine Freigabe."
        : "Ohne Mailadresse – Empfänger nachtragen oder als Brief verschicken.";
      k.aktionen.push({ art: "entwurf", titel: `Nachricht in ${referenz} entworfen`, hinweis, link });
      return { ok: true, vorgang: referenz, link, hinweis };
    }
  }
}

// ---------------------------------------------------------------------------
// Brief vorbereiten
// ---------------------------------------------------------------------------

/** Vergleich zweier Anschriften ohne Rücksicht auf Leerzeichen und Groß/klein. */
function gleicheAnschrift(a: string, b: string): boolean {
  const n = (s: string) => anschriftZeilen(s).join("\n").toLowerCase().replace(/\s+/g, " ");
  return n(a) === n(b);
}

export async function briefEntwerfen(
  eingabe: Record<string, unknown>,
  k: Handlungskontext,
): Promise<unknown> {
  const nummer = nummerAus(eingabe.vorgang_nummer);
  if (!nummer) return { fehler: "Welcher Vorgang? Die Nummer fehlt." };
  const v = await ladeVorgang(nummer);
  if (!v) return { fehler: `Vorgang ${nummer} gibt es nicht.` };
  const referenz = v.referenz ?? `Vorgang ${nummer}`;

  if (!v.entwurf_id) {
    return {
      fehler:
        `In ${referenz} liegt kein Entwurf, aus dem ein Brief werden kann. ` +
        "Erst den Text entwerfen, dann den Brief.",
    };
  }

  // Eine Anschrift aus dem Gespräch: Nur eintragen, wenn der Kontakt noch
  // keine hat. Eine vorhandene überschreibt der Assistent nicht -- ist sie
  // falsch, ändert ein Mensch sie am Kontakt.
  const neu = anschriftZeilen(text(eingabe.anschrift, 400));
  if (neu.length > 0) {
    if (!v.kontakt_id || !v.kontakt_name) {
      return { fehler: `An ${referenz} hängt kein Kontakt – an wen soll der Brief?` };
    }
    const p = pruefeAnschrift([v.kontakt_name, ...neu]);
    if (!p.ok) return { fehler: p.grund };
    const bisher = (v.kontakt_anschrift ?? "").trim();
    if (bisher && !gleicheAnschrift(bisher, neu.join("\n"))) {
      return {
        fehler:
          `Für ${v.kontakt_name} ist schon eine andere Anschrift hinterlegt ` +
          `(${anschriftZeilen(bisher).join(", ")}). Stimmt sie nicht, ändere sie am Kontakt.`,
      };
    }
    if (!bisher) {
      await tx(async (c) => {
        await c.query(
          `UPDATE kontakt SET anschrift = $2 WHERE id = $1 AND coalesce(anschrift, '') = ''`,
          [v.kontakt_id, neu.join("\n")],
        );
        await c.query(
          `INSERT INTO protokoll (vorgang_id, ereignis, details)
           VALUES ($1, 'kontakt_anschrift_gesetzt', $2::jsonb)`,
          [v.id, JSON.stringify({ kontakt_id: v.kontakt_id, wer: werMitAssistent(k) })],
        );
      });
    }
  }

  try {
    const b = await ausEntwurf(v.entwurf_id, werMitAssistent(k));
    k.aktionen.push({
      art: "brief",
      titel: `Brief an ${b.anschrift[0]} vorbereitet`,
      hinweis: "Steht im Postausgang. Probelauf und Versand machst du dort.",
      link: "/briefe",
    });
    return {
      ok: true,
      vorgang: referenz,
      empfaenger: b.anschrift,
      link: "/briefe",
      hinweis:
        "Der Mail-Entwurf ist damit verworfen, damit dasselbe Schreiben nicht " +
        "zweimal rausgeht.",
    };
  } catch (e) {
    return { fehler: (e as Error).message };
  }
}

// ---------------------------------------------------------------------------
// Frist eintragen
// ---------------------------------------------------------------------------

export async function fristAnlegen(
  eingabe: Record<string, unknown>,
  k: Handlungskontext,
): Promise<unknown> {
  const bezeichnung = text(eingabe.bezeichnung, 200);
  const datum = text(eingabe.datum, 10);
  if (!bezeichnung) return { fehler: "Wofür ist die Frist?" };
  const datumFehler = pruefeFristdatum(datum);
  if (datumFehler) return { fehler: datumFehler };

  let objektId: string | null = null;
  const objektRoh = text(eingabe.objekt_id, 60);
  if (UUID.test(objektRoh)) {
    const o = await one<{ id: string }>(`SELECT id FROM objekt WHERE id = $1`, [objektRoh]);
    objektId = o?.id ?? null;
  }

  let vorgang: { id: string; referenz: string | null; objekt_id: string | null } | null = null;
  const nummer = nummerAus(eingabe.vorgang_nummer);
  if (nummer) {
    vorgang = await one<{ id: string; referenz: string | null; objekt_id: string | null }>(
      `SELECT v.id, v.referenz,
              COALESCE(v.objekt_id, (SELECT e.objekt_id FROM einheit e WHERE e.id = v.einheit_id)) AS objekt_id
         FROM vorgang v WHERE v.nummer = $1`,
      [nummer],
    );
    if (!vorgang) return { fehler: `Vorgang ${nummer} gibt es nicht.` };
    objektId = objektId ?? vorgang.objekt_id;
  }

  const v = vorgang;
  const schonDa = await tx(async (c) => {
    const neu = await c.query<{ id: string }>(
      `INSERT INTO frist (objekt_id, bezeichnung, faellig_am, grundlage)
       VALUES ($1, $2, $3::date, $4)
       ON CONFLICT (mandant_id, bezeichnung, faellig_am) DO NOTHING
       RETURNING id`,
      [objektId, bezeichnung, datum, `Assistent, eingetragen von ${k.wer}`],
    );
    if (v) {
      await c.query(
        `UPDATE vorgang
            SET frist = CASE WHEN frist IS NULL OR frist > $2::date THEN $2::date ELSE frist END,
                geaendert_am = now()
          WHERE id = $1`,
        [v.id, datum],
      );
      await c.query(
        `INSERT INTO protokoll (vorgang_id, ereignis, details)
         VALUES ($1, 'frist_gesetzt', $2::jsonb)`,
        [v.id, JSON.stringify({ datum, bezeichnung, wer: werMitAssistent(k) })],
      );
    }
    return neu.rowCount === 0;
  });
  k.aktionen.push({
    art: "frist",
    titel: `Frist ${deutschesDatum(datum)}: ${bezeichnung}`,
    hinweis: schonDa ? "Diese Frist stand schon drin." : "Steht im Cockpit und im Lagebericht.",
    link: vorgang ? `/vorgang/${vorgang.id}` : objektId ? `/objekt/${objektId}` : "/cockpit",
  });
  return {
    ok: true,
    frist: deutschesDatum(datum),
    schon_vorhanden: schonDa,
    vorgang: vorgang?.referenz ?? null,
  };
}
