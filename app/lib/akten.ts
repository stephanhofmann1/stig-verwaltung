import { mkdir, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import { join, normalize, sep } from "node:path";
import { query, one } from "./db";
import {
  ABLAGE_DOKUMENTE,
  erkenneTyp,
  sichererDateiname,
  istArt,
  type Dokumentart,
} from "./dokumente";

/**
 * Die Akten: alle Dokumente der Hausverwaltung in einem Ordnerbaum.
 *
 * Der Anlass (Stephan, 01.12.2026): "Alles an einem Platz. Das Thema
 * Hausverwaltung komplett ausgegliedert von meinen privaten Daten." Bis
 * dahin lag der Großteil in iCloud -- neben privaten Dateien und auf einem
 * Rechner, der wach sein musste.
 *
 * Bauweise: Die Akten sind die Tabelle dokument (db/029, erweitert in
 * db/038). Ein Dokument hat einen Ort aus zwei Teilen:
 *
 *   objekt_id   Das Haus -- oder keins: dann liegt es in den allgemeinen
 *               Akten (Gesellschaft, Steuer, Bank ohne Hausbezug).
 *   ordner      Ein Pfad darunter, z. B. "Behörden/Stadt Gießen".
 *
 * Einen Ordner-Datensatz gibt es nicht. Ein Ordner existiert, wenn etwas
 * darin liegt -- und die Grundordner zeigt die Anwendung immer. Das ist
 * Absicht: Zwei Tabellen, in denen derselbe Ordnername steht, laufen
 * beim ersten Umbenennen auseinander.
 *
 * Was hier ohne Datenbank prüfbar ist, steht oben (tests/akten.test.ts):
 * Ordnerpfade, Dateitypen, der Baum. Darunter die Abfragen.
 */

// ---------------------------------------------------------------------------
// Grundordner
// ---------------------------------------------------------------------------

/**
 * Die Ordner, die jedes Haus und die allgemeinen Akten immer haben.
 *
 * Gewählt nach dem, was in Stephans iCloud-Ordnern tatsächlich lag
 * (Mieterkommunikation, Rechtsfall, Sparkasse, Versorger, Schornsteinfeger,
 * Finanzamt), und benannt so, wie ein Vermieter danach sucht -- nicht nach
 * einer Aktenordnung.
 */
export const GRUNDORDNER = [
  "Verträge",
  "Mieter",
  "Behörden & Steuern",
  "Bank & Finanzierung",
  "Versicherung",
  "Versorger",
  "Handwerker & Rechnungen",
  "Rechtliches",
  "Korrespondenz",
  "Sonstiges",
] as const;

/** Wie viele Stufen ein Ordnerpfad haben darf -- dieselbe Grenze wie db/038. */
export const MAX_STUFEN = 8;
const MAX_STUFE_LAENGE = 80;

/**
 * Macht aus einer Eingabe einen Ordnerpfad.
 *
 * Eingaben kommen aus drei Richtungen: getippt, vorgeschlagen von der KI,
 * und beim Ordner-Upload aus dem relativen Pfad, den der Browser schickt
 * ("Gießen/Mieterkommunikation/Gewerbe/vertrag.pdf"). Alle drei werden
 * gleich behandelt:
 *
 *   - Schrägstriche trennen Stufen; Backslashes auch (Windows).
 *   - Leere Stufen, "." und ".." fallen weg. Ein ".." ist hier kein Angriff
 *     auf die Platte -- der Ordner ist Anzeige-Text --, aber ein Ordner
 *     namens ".." wäre in der Oberfläche ein Rätsel.
 *   - Steuerzeichen fallen weg, Leerraum wird zusammengezogen.
 *   - Höchstens MAX_STUFEN Stufen; was tiefer liegt, wird an die letzte
 *     erlaubte Stufe angehängt statt verworfen -- sonst lägen zwei
 *     verschiedene tiefe Ordner nach dem Import im selben.
 */
export function normalisiereOrdner(roh: string | null | undefined): string {
  const stufen = String(roh ?? "")
    .split(/[/\\]+/)
    .map((s) =>
      s
        .replace(/[\u0000-\u001f\u007f]/g, "")
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, MAX_STUFE_LAENGE),
    )
    .filter((s) => s !== "" && s !== "." && s !== "..");

  if (stufen.length > MAX_STUFEN) {
    const rest = stufen.slice(MAX_STUFEN - 1).join(" – ").slice(0, MAX_STUFE_LAENGE);
    return [...stufen.slice(0, MAX_STUFEN - 1), rest].join("/");
  }
  return stufen.join("/");
}

/** Der Ordner, in dem eine Datei aus einem Ordner-Upload landet. */
export function ordnerAusRelativpfad(zielOrdner: string, relativ: string): string {
  const teile = String(relativ ?? "").split(/[/\\]+/);
  teile.pop(); // der Dateiname selbst
  return normalisiereOrdner([zielOrdner, ...teile].join("/"));
}

// ---------------------------------------------------------------------------
// Welche Dateien in die Akten dürfen
// ---------------------------------------------------------------------------

/**
 * Mehr Typen als bei Grundrissen (lib/dokumente.ts): In den Akten liegen
 * auch Word- und Excel-Dateien und einfache Textdateien. Entschieden wird
 * weiter am Inhalt; nur bei den Office-Formaten zusätzlich an der Endung,
 * weil ein .docx und ein .xlsx am Anfang beide schlicht ein ZIP-Archiv sind.
 *
 * Nicht dabei: .pages und .numbers. Das sind Ordner, keine Dateien, und
 * der Browser lädt sie nicht als eine Datei hoch. Wer sie in den Akten
 * haben will, exportiert sie als PDF -- der Import meldet sie.
 */
export const AKTEN_TYPEN = [
  { mime: "application/pdf", endung: ".pdf", name: "PDF" },
  { mime: "image/png", endung: ".png", name: "PNG" },
  { mime: "image/jpeg", endung: ".jpg", name: "JPEG" },
  { mime: "image/heic", endung: ".heic", name: "HEIC" },
  {
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    endung: ".docx",
    name: "Word",
  },
  {
    mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    endung: ".xlsx",
    name: "Excel",
  },
  { mime: "text/plain", endung: ".txt", name: "Text" },
] as const;

const AKTEN_ENDUNGEN: Set<string> = new Set(AKTEN_TYPEN.map((t) => t.endung));

/** 40 MB: Ein mehrseitiger Scan in Farbe kommt auf 20-30 MB. */
export const AKTEN_GRENZE_BYTES = 40 * 1024 * 1024;

function endungAus(name: string): string {
  return (String(name ?? "").match(/\.[A-Za-z0-9]+$/)?.[0] ?? "").toLowerCase();
}

/** Sieht der Inhalt nach Text aus? Kein NUL, gültiges UTF-8. */
function istText(inhalt: Uint8Array): boolean {
  const probe = inhalt.subarray(0, 64 * 1024);
  if (probe.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(probe);
    return true;
  } catch {
    return false;
  }
}

export type AktenPruefung =
  | { ok: true; mime: string; endung: string }
  | { ok: false; fehler: string };

export function pruefeAktendatei(inhalt: Uint8Array, dateiname: string): AktenPruefung {
  if (inhalt.length === 0) return { ok: false, fehler: "Die Datei ist leer." };
  if (inhalt.length > AKTEN_GRENZE_BYTES) {
    return {
      ok: false,
      fehler:
        `Die Datei ist ${(inhalt.length / 1024 / 1024).toFixed(1)} MB groß. ` +
        `Mehr als ${AKTEN_GRENZE_BYTES / 1024 / 1024} MB werden nicht angenommen.`,
    };
  }

  const typ = erkenneTyp(inhalt);
  if (typ) return { ok: true, ...typ };

  const endung = endungAus(dateiname);
  // PK\x03\x04: ein ZIP. Ob Word oder Excel, sagt nur die Endung.
  const zip = inhalt.length > 4 &&
    inhalt[0] === 0x50 && inhalt[1] === 0x4b && inhalt[2] === 0x03 && inhalt[3] === 0x04;
  if (zip && (endung === ".docx" || endung === ".xlsx")) {
    const t = AKTEN_TYPEN.find((x) => x.endung === endung)!;
    return { ok: true, mime: t.mime, endung: t.endung };
  }

  if ([".txt", ".csv", ".md", ".eml"].includes(endung) && istText(inhalt)) {
    return { ok: true, mime: "text/plain", endung: ".txt" };
  }

  return {
    ok: false,
    fehler:
      "Dieser Dateityp wird nicht angenommen. Erlaubt sind " +
      AKTEN_TYPEN.map((t) => t.name).join(", ") +
      ". Pages- und Numbers-Dateien bitte vorher als PDF exportieren.",
  };
}

/**
 * Der Pfad auf der Platte. Dasselbe Muster wie ablagePfad() in
 * lib/dokumente.ts -- Hash, Endung, Monat, nie ein Name von außen --,
 * nur mit den zusätzlichen Endungen der Akten.
 */
export function aktenPfad(hash: string, endung: string, monat: string): string {
  if (!/^[0-9a-f]{8,64}$/.test(hash)) throw new Error(`Kein Inhaltshash: ${JSON.stringify(hash)}`);
  if (!AKTEN_ENDUNGEN.has(endung)) throw new Error(`Keine erlaubte Endung: ${JSON.stringify(endung)}`);
  if (!/^\d{4}-\d{2}$/.test(monat)) throw new Error(`Kein Monat: ${JSON.stringify(monat)}`);
  const pfad = normalize(join(ABLAGE_DOKUMENTE, monat, `${hash}${endung}`));
  if (!pfad.startsWith(normalize(ABLAGE_DOKUMENTE) + sep)) {
    throw new Error(`Pfad führt aus der Ablage heraus: ${pfad}`);
  }
  return pfad;
}

export function inhaltsHash(inhalt: Uint8Array): string {
  return createHash("sha256").update(inhalt).digest("hex");
}

// ---------------------------------------------------------------------------
// Der Baum
// ---------------------------------------------------------------------------

export interface OrdnerKnoten {
  name: string;
  pfad: string;
  /** Dokumente genau in diesem Ordner. */
  anzahl: number;
  /** Dokumente in diesem Ordner und allen darunter. */
  gesamt: number;
  kinder: OrdnerKnoten[];
}

/**
 * Baut aus (ordner, anzahl)-Zeilen einen Baum, die Grundordner immer dabei.
 *
 * Sortierung: Grundordner in ihrer festen Reihenfolge zuerst, danach alles
 * andere alphabetisch (deutsch). So steht "Verträge" immer an derselben
 * Stelle, egal wie viel dazugekommen ist.
 */
export function baueBaum(zeilen: Array<{ ordner: string; anzahl: number }>): OrdnerKnoten {
  const wurzel: OrdnerKnoten = { name: "", pfad: "", anzahl: 0, gesamt: 0, kinder: [] };

  const finde = (pfad: string): OrdnerKnoten => {
    if (pfad === "") return wurzel;
    let knoten = wurzel;
    let bisher = "";
    for (const teil of pfad.split("/")) {
      bisher = bisher ? `${bisher}/${teil}` : teil;
      let kind = knoten.kinder.find((k) => k.name === teil);
      if (!kind) {
        kind = { name: teil, pfad: bisher, anzahl: 0, gesamt: 0, kinder: [] };
        knoten.kinder.push(kind);
      }
      knoten = kind;
    }
    return knoten;
  };

  for (const g of GRUNDORDNER) finde(g);
  for (const z of zeilen) finde(normalisiereOrdner(z.ordner)).anzahl += Number(z.anzahl) || 0;

  const rang = (name: string) => {
    const i = (GRUNDORDNER as readonly string[]).indexOf(name);
    return i < 0 ? GRUNDORDNER.length : i;
  };
  const ordne = (k: OrdnerKnoten): number => {
    k.kinder.sort((a, b) => rang(a.name) - rang(b.name) || a.name.localeCompare(b.name, "de"));
    k.gesamt = k.anzahl + k.kinder.reduce((s, c) => s + ordne(c), 0);
    return k.gesamt;
  };
  ordne(wurzel);
  return wurzel;
}

/**
 * Die Stelle, an der man steht, als Brotkrumen: [{name, pfad}, ...].
 */
export function brotkrumen(pfad: string): Array<{ name: string; pfad: string }> {
  const teile = normalisiereOrdner(pfad).split("/").filter(Boolean);
  return teile.map((name, i) => ({ name, pfad: teile.slice(0, i + 1).join("/") }));
}

/**
 * Macht aus einer Sucheingabe eine websearch-Abfrage für Postgres.
 *
 * websearch_to_tsquery verträgt beliebige Eingaben ohne Syntaxfehler; hier
 * wird nur gekürzt und Steuerzeichen entfernt. Leer bleibt leer -- dann
 * wird nicht gesucht, sondern der Ordner gezeigt.
 */
export function suchbegriff(roh: string | null | undefined): string {
  return String(roh ?? "").replace(/[\u0000-\u001f\u007f]/g, " ").trim().slice(0, 200);
}

// ---------------------------------------------------------------------------
// Datenbank
// ---------------------------------------------------------------------------

/** "allgemein" oder eine Objektkennung. */
export type Bereich = "allgemein" | string;

export interface AktenZeile {
  id: string;
  art: Dokumentart;
  bezeichnung: string | null;
  dateiname: string;
  mime_typ: string | null;
  groesse_bytes: string | null;
  ordner: string;
  objekt_id: string | null;
  objekt: string | null;
  einheit_id: string | null;
  mietverhaeltnis_id: string | null;
  dokumentdatum: string | null;
  absender: string | null;
  quelle: string;
  vorgang_id: string | null;
  angelegt_am: string;
  /** Stand des Briefs, wenn das Dokument ein versandter Brief ist (db/046). */
  brief_status: string | null;
}

const AKTEN_SPALTEN = `d.id, d.art, d.bezeichnung, d.dateiname, d.mime_typ,
       d.groesse_bytes::text, d.ordner, d.objekt_id, o.name AS objekt,
       d.einheit_id, d.mietverhaeltnis_id, d.dokumentdatum::text, d.absender,
       d.quelle, d.vorgang_id, d.angelegt_am::text,
       (SELECT b.status FROM brief b WHERE b.dokument_id = d.id
         ORDER BY b.angelegt_am DESC LIMIT 1) AS brief_status`;

/**
 * Wo ein Dokument im Baum steht: Hat es ein Haus, dann dort. Hängt es nur
 * an einer Einheit oder einem Mietverhältnis (db/029), steht es im Haus
 * dieser Einheit -- sonst fände man die Grundrisse in den Akten nicht.
 */
const OBJEKT_DES_DOKUMENTS = `COALESCE(d.objekt_id,
         (SELECT e.objekt_id FROM einheit e WHERE e.id = d.einheit_id),
         (SELECT e.objekt_id FROM mietverhaeltnis mv
            JOIN einheit e ON e.id = mv.einheit_id
           WHERE mv.id = d.mietverhaeltnis_id))`;

/** Anzahl je Ordner in einem Bereich -- für den Baum. */
export async function ordnerZaehlung(
  bereich: Bereich,
): Promise<Array<{ ordner: string; anzahl: number }>> {
  const objekt = bereich === "allgemein" ? null : bereich;
  const zeilen = await query<{ ordner: string; anzahl: string }>(
    `SELECT CASE WHEN d.ordner = '' AND (d.einheit_id IS NOT NULL OR d.mietverhaeltnis_id IS NOT NULL)
                 THEN 'Mieter' ELSE d.ordner END AS ordner,
            count(*)::text AS anzahl
       FROM dokument d
      WHERE ${OBJEKT_DES_DOKUMENTS} IS NOT DISTINCT FROM $1::uuid
      GROUP BY 1`,
    [objekt],
  );
  return zeilen.map((z) => ({ ordner: z.ordner, anzahl: Number(z.anzahl) }));
}

/** Die Dokumente genau in einem Ordner. */
export async function dokumenteImOrdner(bereich: Bereich, ordner: string): Promise<AktenZeile[]> {
  const objekt = bereich === "allgemein" ? null : bereich;
  return query<AktenZeile>(
    `SELECT ${AKTEN_SPALTEN}
       FROM dokument d
       LEFT JOIN objekt o ON o.id = d.objekt_id
      WHERE ${OBJEKT_DES_DOKUMENTS} IS NOT DISTINCT FROM $1::uuid
        AND (CASE WHEN d.ordner = '' AND (d.einheit_id IS NOT NULL OR d.mietverhaeltnis_id IS NOT NULL)
                  THEN 'Mieter' ELSE d.ordner END) = $2
      ORDER BY coalesce(d.dokumentdatum, d.angelegt_am::date) DESC, d.dateiname
      LIMIT 500`,
    [objekt, ordner],
  );
}

/** Volltextsuche über alle Akten des Mandanten, oder nur eines Bereichs. */
export async function sucheInAkten(begriff: string, bereich?: Bereich | null): Promise<AktenZeile[]> {
  const b = suchbegriff(begriff);
  if (!b) return [];
  const objekt = !bereich || bereich === "allgemein" ? null : bereich;
  return query<AktenZeile>(
    `SELECT ${AKTEN_SPALTEN}
       FROM dokument d
       LEFT JOIN objekt o ON o.id = d.objekt_id
      WHERE (d.suchtext @@ websearch_to_tsquery('german', $1)
             OR d.dateiname ILIKE '%' || $1 || '%'
             OR d.bezeichnung ILIKE '%' || $1 || '%')
        AND ($2::uuid IS NULL OR ${OBJEKT_DES_DOKUMENTS} = $2::uuid)
      ORDER BY ts_rank(d.suchtext, websearch_to_tsquery('german', $1)) DESC,
               d.angelegt_am DESC
      LIMIT 100`,
    [b, objekt],
  );
}

/** Ein Dokument mit Ort -- für Umbenennen und Verschieben. */
export async function aktenDokument(id: string): Promise<AktenZeile | null> {
  return one<AktenZeile>(
    `SELECT ${AKTEN_SPALTEN}
       FROM dokument d LEFT JOIN objekt o ON o.id = d.objekt_id
      WHERE d.id = $1`,
    [id],
  );
}

export interface NeueAkte {
  objekt_id: string | null;
  einheit_id?: string | null;
  mietverhaeltnis_id?: string | null;
  ordner: string;
  art?: string;
  bezeichnung?: string | null;
  dateiname: string;
  inhalt: Uint8Array;
  mime: string;
  endung: string;
  quelle: "upload" | "posteingang" | "import" | "mail" | "postausgang";
  dokumentdatum?: string | null;
  absender?: string | null;
  volltext?: string | null;
  vorgang_id?: string | null;
}

export type AblageErgebnis =
  | { ok: true; id: string; neu: true }
  | { ok: true; id: string; neu: false; ordner: string };

/**
 * Legt eine geprüfte Datei in die Akten.
 *
 * Liegt derselbe Inhalt schon da (ganzer SHA-256, nur im eigenen
 * Mandanten -- RLS), wird nichts doppelt angelegt: Zurück kommt das
 * vorhandene Dokument mit seinem Ordner. Beim Import aus iCloud ist das
 * der Normalfall für Dateien, die in mehreren Ordnern als Kopie lagen.
 */
export async function legeInAkten(e: NeueAkte): Promise<AblageErgebnis> {
  const hash = inhaltsHash(e.inhalt);
  const da = await one<{ id: string; ordner: string }>(
    `SELECT id, ordner FROM dokument WHERE inhalt_hash = $1 LIMIT 1`,
    [hash],
  );
  if (da) return { ok: true, id: da.id, neu: false, ordner: da.ordner };

  const monat = new Date().toISOString().slice(0, 7);
  const pfad = aktenPfad(hash.slice(0, 24), e.endung, monat);
  await mkdir(join(ABLAGE_DOKUMENTE, monat), { recursive: true });
  await writeFile(pfad, Buffer.from(e.inhalt));

  const art = e.art && istArt(e.art) ? e.art : "sonstige";
  const [zeile] = await query<{ id: string }>(
    `INSERT INTO dokument
       (objekt_id, einheit_id, mietverhaeltnis_id, art, bezeichnung, dateiname,
        mime_typ, groesse_bytes, ablage_pfad, ordner, quelle, inhalt_hash,
        dokumentdatum, absender, volltext, vorgang_id)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::date,$14,$15,$16)
     RETURNING id`,
    [
      e.objekt_id,
      e.einheit_id ?? null,
      e.mietverhaeltnis_id ?? null,
      art,
      e.bezeichnung ?? null,
      sichererDateiname(e.dateiname),
      e.mime,
      e.inhalt.length,
      pfad,
      normalisiereOrdner(e.ordner),
      e.quelle,
      hash,
      e.dokumentdatum ?? null,
      e.absender ?? null,
      e.volltext ?? null,
      e.vorgang_id ?? null,
    ],
  );
  return { ok: true, id: zeile.id, neu: true };
}

/** Verschiebt oder benennt um. Was nicht übergeben wird, bleibt. */
export async function aendereAkte(
  id: string,
  a: { objekt_id?: string | null; ordner?: string; bezeichnung?: string | null; art?: string },
): Promise<boolean> {
  const art = a.art !== undefined && istArt(a.art) ? a.art : null;
  const zeile = await one<{ id: string }>(
    `UPDATE dokument SET
        objekt_id   = CASE WHEN $2 THEN $3::uuid ELSE objekt_id END,
        ordner      = coalesce($4, ordner),
        bezeichnung = CASE WHEN $5 THEN nullif($6, '') ELSE bezeichnung END,
        art         = coalesce($7, art),
        geaendert_am = now()
      WHERE id = $1
      RETURNING id`,
    [
      id,
      a.objekt_id !== undefined,
      a.objekt_id ?? null,
      a.ordner !== undefined ? normalisiereOrdner(a.ordner) : null,
      a.bezeichnung !== undefined,
      a.bezeichnung ?? "",
      art,
    ],
  );
  return !!zeile;
}

/** Ein Ordner wird umbenannt: alle Dokumente darin und darunter ziehen um. */
export async function benenneOrdnerUm(bereich: Bereich, alt: string, neu: string): Promise<number> {
  const a = normalisiereOrdner(alt);
  const n = normalisiereOrdner(neu);
  if (!a || !n || a === n) return 0;
  const objekt = bereich === "allgemein" ? null : bereich;
  const zeilen = await query<{ id: string }>(
    `UPDATE dokument d
        SET ordner = $3 || substr(d.ordner, length($2) + 1), geaendert_am = now()
      WHERE d.objekt_id IS NOT DISTINCT FROM $1::uuid
        AND (d.ordner = $2 OR left(d.ordner, length($2) + 1) = $2 || '/')
      RETURNING d.id`,
    [objekt, a, n],
  );
  return zeilen.length;
}
