import { query } from "./db";
// Die Rundung auf eine lesbare Stufe gibt es genau einmal, in lib/diagramm.ts.
// Der Verweis ist gegenseitig (dort wird `anteil` von hier geholt) und das ist
// unbedenklich: Beide Seiten tauschen nur Funktionen aus, die erst beim Aufruf
// gebraucht werden, nicht beim Laden des Moduls.
import { lesbareStufe } from "./diagramm";
import { monatsStatus, type StandZeile, type ZahlStatus } from "./mieter";
import { dritterWerktag, type Rueckstand } from "./mahnstufen";
import { mahnstand, hoechsteMonatsmiete } from "./rueckstaende";
import { zurueckgestellteIds } from "./mahnablauf";
import { freigabe } from "./mahnfreigabe";
import { verfuegbarkeit, type Verfuegbarkeit } from "./oeffentlich";

/**
 * Die Kennzahlen des Vermieter-Cockpits.
 *
 * Aufgeteilt in zwei Haelften, und die Trennung ist der Zweck der Datei:
 *
 *   OBEN   reine Rechnerei. Kein Datenbankzugriff, kein `new Date()` ohne
 *          Uebergabe. Jede dieser Funktionen hat Tests in
 *          tests/kennzahlen.test.ts.
 *   UNTEN  das Lesen aus der Datenbank. Nur Abfragen und Zusammenstellen;
 *          gerechnet wird dort nichts.
 *
 * Der Grund fuer die Trennung ist derselbe wie in mahnstufen.ts: Eine Zahl
 * auf der Startseite wird geglaubt. Steht die Rechnung mitten in einer
 * Abfrage, laesst sie sich nur mit laufender Datenbank und echtem Bestand
 * pruefen -- also praktisch nie.
 *
 * Die wichtigste Regel in dieser Datei ist eine Verneinung: **Eine
 * Kennzahl, die auf unvollstaendigen Daten beruht, behauptet keine Zahl.**
 * `objekt.zahlungsdaten_ab` (db/023) sagt, ab wann Kontoumsaetze vorliegen.
 * Monate davor sind nicht unbezahlt, sondern unbekannt. Beides zu addieren
 * waere der teuerste Fehler, den diese Seite machen kann -- die Begruendung
 * steht ausfuehrlich in mahnstufen.ts und in lib/mieter.ts.
 */

// ===========================================================================
// Reine Rechnerei
// ===========================================================================

/** Auf zwei Stellen, damit sich Cent-Reste nicht aufsummieren. */
function runde(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Der Tag eines Zeitpunkts als ISO-Datum, ohne Uhrzeit. */
export function isoTag(d: Date): string {
  return d.toISOString().slice(0, 10);
}

/**
 * Ganze Tage von heute bis zu einem Datum. Negativ heisst: schon vorbei.
 *
 * Beide Seiten werden auf Mitternacht UTC normiert. Ohne das haengt das
 * Ergebnis an der Uhrzeit des Seitenaufrufs -- eine Frist waere morgens
 * "in 30 Tagen" und abends "in 29".
 */
export function tageBis(isoDatum: string, heute: Date): number {
  const ziel = Date.parse(isoDatum.slice(0, 10) + "T00:00:00Z");
  const jetzt = Date.parse(isoTag(heute) + "T00:00:00Z");
  return Math.round((ziel - jetzt) / 86_400_000);
}

/** Datum plus n Monate, auf Monatsebene (fuer Zeitfenster). */
export function plusMonate(d: Date, n: number): Date {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  x.setUTCMonth(x.getUTCMonth() + n);
  return x;
}

/** Erster des Monats als ISO-Datum. */
export function monatsErster(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-01`;
}

// --- 1. Fristen -------------------------------------------------------------

export type Dringlichkeit = "verstrichen" | "kritisch" | "knapp" | "ruhig";

export interface FristZeile {
  bezeichnung: string;
  faellig_am: string;
  grundlage: string | null;
  betrag: string | null;
  haengt_an: string | null;
  /** Das Haus, zu dem die Frist gehoert -- das Ziel ihrer Zeile im Cockpit. */
  objekt_id?: string | null;
}

export interface FristLage extends FristZeile {
  resttage: number;
  dringlichkeit: Dringlichkeit;
}

/**
 * Wie dringend ist eine Frist?
 *
 * Die Schwellen sind dieselben wie im Lagebericht (lib/lagebericht.ts):
 * haengt die Frist an einem Dritten -- einem Versorger, der Zahlen
 * nachliefern muss, der WEG-Verwaltung --, zaehlt sie frueher als kritisch.
 * Man kann sie nicht am letzten Tag noch selbst erledigen.
 *
 * Bei § 556 Abs. 3 Satz 2 BGB heisst zu spaet nicht "spaeter", sondern die
 * Nachforderung ist weg. Deshalb faengt die Warnung 90 Tage vorher an und
 * nicht 30.
 */
export function fristDringlichkeit(
  resttage: number,
  haengtAn: string | null,
): Dringlichkeit {
  if (resttage < 0) return "verstrichen";
  const schwelle = haengtAn ? 60 : 30;
  if (resttage <= schwelle) return "kritisch";
  if (resttage <= 90) return "knapp";
  return "ruhig";
}

/** Fristen mit Resttagen, die naechste zuerst. */
export function fristenLage(zeilen: FristZeile[], heute: Date): FristLage[] {
  return zeilen
    .map((f) => {
      const resttage = tageBis(f.faellig_am, heute);
      return {
        ...f,
        resttage,
        dringlichkeit: fristDringlichkeit(resttage, f.haengt_an),
      };
    })
    .sort((a, b) => a.resttage - b.resttage);
}

// --- 3. Geld im laufenden Monat ---------------------------------------------

export interface MonatsPosten {
  mietverhaeltnis_id: string;
  soll: number;
  gezahlt: number;
  status: ZahlStatus;
}

export interface MonatsGeld {
  /** Sollstellungen im Monat. 0 = der Nachtlauf hat noch nichts erzeugt. */
  anzahl: number;
  soll: number;
  bezahlt: number;
  /** Faellig und nicht gedeckt -- nur aus Monaten MIT Kontodaten. */
  offen: number;
  /** Mietverhaeltnisse hinter `offen`. */
  offenBetroffen: number;
  /** Gestellt, aber die Schonfrist laeuft noch. Kein Rueckstand. */
  nochNichtFaellig: number;
  /**
   * Betrag aus Posten ohne Kontodaten. Zaehlt absichtlich NICHT in `offen`:
   * ohne Auszug ist unbekannt, ob gezahlt wurde, und Unbekanntes ist kein
   * Rueckstand.
   */
  unabgeglichen: number;
  unabgeglichenAnzahl: number;
  /**
   * Darf ueber offene Betraege ueberhaupt etwas gesagt werden?
   *
   * false heisst: es gibt keinen einzigen Posten mit Kontodaten. Dann ist
   * `offen` zwangslaeufig 0 -- und eine angezeigte Null waere die Aussage
   * "alles bezahlt", also eine Behauptung ueber Daten, die es nicht gibt.
   */
  belastbar: boolean;
}

/**
 * Fasst den laufenden Monat zusammen.
 *
 * Der Status je Posten kommt von monatsStatus() aus lib/mieter.ts -- dort
 * steckt die Unterscheidung zwischen "offen" und "noch nicht abgeglichen",
 * und sie wird hier nicht noch einmal nachgebaut.
 */
export function monatsGeld(posten: MonatsPosten[]): MonatsGeld {
  let soll = 0;
  let bezahlt = 0;
  let offen = 0;
  let nochNichtFaellig = 0;
  let unabgeglichen = 0;
  let unabgeglichenAnzahl = 0;
  const betroffen = new Set<string>();
  let mitDaten = 0;

  for (const p of posten) {
    const rest = runde(p.soll - p.gezahlt);
    soll += p.soll;
    // Gedeckelt: Eine Zuordnung ist nie hoeher als der offene Betrag
    // (lib/zuordnung.ts), aber "1.200 von 1.000 bezahlt" waere auch kein
    // Satz, den man einem Vermieter morgens zeigt.
    bezahlt += Math.min(p.gezahlt, p.soll);

    if (p.status === "nicht_abgeglichen") {
      unabgeglichen += rest;
      unabgeglichenAnzahl++;
      continue;
    }
    mitDaten++;
    if (p.status === "nicht_faellig") {
      nochNichtFaellig += rest;
    } else if (p.status === "offen" || p.status === "teilweise") {
      offen += rest;
      betroffen.add(p.mietverhaeltnis_id);
    }
  }

  return {
    anzahl: posten.length,
    soll: runde(soll),
    bezahlt: runde(bezahlt),
    offen: runde(offen),
    offenBetroffen: betroffen.size,
    nochNichtFaellig: runde(nochNichtFaellig),
    unabgeglichen: runde(unabgeglichen),
    unabgeglichenAnzahl,
    belastbar: mitDaten > 0,
  };
}

// --- 4. Rueckstaende --------------------------------------------------------

export interface RueckstandsLage {
  /** Rueckstaende, fuer die ein Schreiben vorgesehen waere. */
  zuSchreiben: number;
  summe: number;
  /** Sichtbar, aber unter der Schwelle -- kein Schreiben. */
  beobachten: number;
  summeBeobachten: number;
  /** Faelle mit Betraegen aus Monaten ohne Kontodaten. */
  ungeklaert: number;
  summeUngeklaert: number;
}

/**
 * Zaehlt die Rueckstaende zusammen, die mahnstand() geliefert hat.
 *
 * `summe` enthaelt nur `offen`, nie `offen_ohne_daten`. Die beiden Zahlen
 * stehen im Cockpit nebeneinander und werden nie addiert -- aus demselben
 * Grund, aus dem mahnstufen.ts sie trennt.
 */
export function rueckstandsLage(stand: Rueckstand[]): RueckstandsLage {
  const zuSchreiben = stand.filter(
    (r) => r.stufe === "mahnung" || r.stufe === "erinnerung",
  );
  const beobachten = stand.filter((r) => r.stufe === "faellig" && r.offen >= 1);
  const ungeklaert = stand.filter((r) => r.offen_ohne_daten >= 1);
  const summe = (liste: Rueckstand[], feld: "offen" | "offen_ohne_daten") =>
    runde(liste.reduce((s, r) => s + r[feld], 0));

  return {
    zuSchreiben: zuSchreiben.length,
    summe: summe(zuSchreiben, "offen"),
    beobachten: beobachten.length,
    summeBeobachten: summe(beobachten, "offen"),
    ungeklaert: ungeklaert.length,
    summeUngeklaert: summe(ungeklaert, "offen_ohne_daten"),
  };
}

// --- 5. Leerstand -----------------------------------------------------------

export interface EinheitLage {
  objekt: string;
  einheit: string;
  status: Verfuegbarkeit;
  frei_ab: string | null;
  hinweis: string | null;
}

export interface LeerstandsLage {
  frei: EinheitLage[];
  /** Wird im Zeitfenster frei. Ohne Termin zuerst -- das ist das Offene. */
  bald: EinheitLage[];
  belegt: number;
  gesamt: number;
}

/**
 * Leerstand und was bald frei wird.
 *
 * Die Einheiten kommen aus verfuegbarkeit() in lib/oeffentlich.ts, also aus
 * derselben Ableitung, die auch die Website speist. Das ist Absicht: Zwei
 * Belegungslogiken laufen auseinander, und dann bewirbt eine von beiden ein
 * bewohntes Zimmer. Die Beweislast liegt dort beim Leerstand -- aus
 * fehlenden Daten entsteht nie "frei".
 */
export function leerstandsLage(
  einheiten: EinheitLage[],
  heute: Date,
  monate = 3,
): LeerstandsLage {
  const grenze = plusMonate(heute, monate);
  const imFenster = (e: EinheitLage) =>
    e.frei_ab === null ||
    Date.parse(e.frei_ab.slice(0, 10) + "T00:00:00Z") <= grenze.getTime();

  const nachTermin = (a: EinheitLage, b: EinheitLage) => {
    // Ohne Termin nach oben: Ein Zimmer, dessen Auszugsdatum am Nachmieter
    // haengt, ist die Aufgabe -- nicht das mit dem festen Datum.
    if ((a.frei_ab === null) !== (b.frei_ab === null)) return a.frei_ab === null ? -1 : 1;
    if (a.frei_ab && b.frei_ab && a.frei_ab !== b.frei_ab)
      return a.frei_ab < b.frei_ab ? -1 : 1;
    return a.einheit.localeCompare(b.einheit, "de");
  };

  return {
    frei: einheiten.filter((e) => e.status === "frei").sort(nachTermin),
    bald: einheiten
      .filter((e) => e.status === "bald" && imFenster(e))
      .sort(nachTermin),
    belegt: einheiten.filter((e) => e.status === "belegt").length,
    gesamt: einheiten.length,
  };
}

// --- 6. Cashflow ------------------------------------------------------------

export interface CashflowZeile {
  /** "YYYY-MM". */
  monat: string;
  ein: number;
  aus: number;
  /** Anteil der Eingaenge, der einer Sollstellung zugeordnet ist. */
  miete: number;
}

export interface CashflowBalken extends CashflowZeile {
  /** Eingaenge ohne Zuordnung zu einer Sollstellung. */
  sonstige: number;
}

/**
 * Macht aus den vorhandenen Monaten eine lueckenlose Reihe.
 *
 * Ein Monat ohne Buchung fehlt in der Abfrage. Wuerde man einfach die
 * gelieferten Zeilen zeichnen, ruecken die Balken zusammen und ein
 * Ausfallmonat -- genau der interessante -- verschwindet.
 */
export function cashflowReihe(
  zeilen: CashflowZeile[],
  bis: Date,
  monate = 12,
): CashflowBalken[] {
  const nach = new Map(zeilen.map((z) => [z.monat.slice(0, 7), z]));
  const aus: CashflowBalken[] = [];
  for (let i = monate - 1; i >= 0; i--) {
    const d = plusMonate(new Date(Date.UTC(bis.getUTCFullYear(), bis.getUTCMonth(), 1)), -i);
    const schluessel = monatsErster(d).slice(0, 7);
    const z = nach.get(schluessel);
    const ein = runde(z?.ein ?? 0);
    // Gedeckelt, weil eine Zuordnung nie hoeher sein kann als die Buchung,
    // zu der sie gehoert -- eine negative "sonstige" Einnahme waere Unsinn.
    const miete = Math.min(runde(z?.miete ?? 0), ein);
    aus.push({
      monat: schluessel,
      ein,
      miete,
      sonstige: runde(ein - miete),
      aus: runde(z?.aus ?? 0),
    });
  }
  return aus;
}

/** Der groesste Balken der Reihe -- der Bezugswert fuer alle anderen. */
export function spitze(reihe: CashflowBalken[]): number {
  return reihe.reduce((m, b) => Math.max(m, b.ein, b.aus), 0);
}

/** Anteil eines Werts an der Spitze, 0 bis 1. */
export function anteil(wert: number, maximum: number): number {
  if (!(maximum > 0) || !(wert > 0)) return 0;
  return Math.min(1, wert / maximum);
}

// --- 7. Zustand der Automatik -----------------------------------------------

export type LaufLage = "nie" | "steht" | "gescheitert" | "hinweise" | "ok";

export interface LaufZeile {
  name: string;
  begonnen_am: string;
  ok: boolean;
  hinweise: string[];
  ergebnis?: unknown;
}

export interface AutomatikPosten {
  name: string;
  lage: LaufLage;
  begonnen_am: string | null;
  /** Wie viele Laeufe dieser Art zuletzt hintereinander gescheitert sind. */
  serie: number;
  hinweis: string | null;
}

/**
 * Der Zustand eines einzelnen Laufs.
 *
 * Die Reihenfolge ist die Logik: "steht" kommt vor "gescheitert", weil ein
 * alter Erfolgslauf schlimmer ist als ein frischer Fehler. Ein ok von
 * vorletzter Woche ist kein ok -- es bedeutet, dass der Zeitplaner die
 * Anwendung nicht erreicht, und dann sind alle anderen Zahlen auf dieser
 * Seite ebenfalls von vorletzter Woche.
 */
export function laufLage(
  l: { begonnen_am: string; ok: boolean; hinweise: string[] } | undefined,
  heute: Date,
  maxStunden = 26,
): LaufLage {
  if (!l) return "nie";
  const stunden = (heute.getTime() - Date.parse(l.begonnen_am)) / 3_600_000;
  if (stunden > maxStunden) return "steht";
  if (!l.ok) return "gescheitert";
  if (l.hinweise.length > 0) return "hinweise";
  return "ok";
}

/**
 * Wie viele Laeufe hintereinander gescheitert sind, vom jüngsten aus.
 *
 * Das ist der Unterschied zwischen einer Stoerung und einem Dauerzustand.
 * Ein Lauf, der seit drei Wochen an einem abgelaufenen Token scheitert,
 * sieht in einer Momentaufnahme genauso aus wie einer, der gestern einmal
 * umgefallen ist -- und nur der erste gehoert aufs Cockpit.
 */
export function serieGescheitert(laeufe: Array<{ ok: boolean }>): number {
  let n = 0;
  for (const l of laeufe) {
    if (l.ok) break;
    n++;
  }
  return n;
}

/** Laeufe einer Art, jüngster zuerst. */
function jeName(zeilen: LaufZeile[], name: string): LaufZeile[] {
  return zeilen
    .filter((z) => z.name === name)
    .sort((a, b) => Date.parse(b.begonnen_am) - Date.parse(a.begonnen_am));
}

/** Zustand je erwarteter Lauf, Auffaelliges zuerst. */
export function automatikLage(
  zeilen: LaufZeile[],
  erwartet: readonly string[],
  heute: Date,
): AutomatikPosten[] {
  const rang: Record<LaufLage, number> = {
    nie: 0,
    steht: 1,
    gescheitert: 2,
    hinweise: 3,
    ok: 4,
  };

  return erwartet
    .map((name) => {
      const liste = jeName(zeilen, name);
      const neuester = liste[0];
      return {
        name,
        lage: laufLage(neuester, heute),
        begonnen_am: neuester?.begonnen_am ?? null,
        serie: serieGescheitert(liste),
        hinweis: neuester?.hinweise[0] ?? null,
      };
    })
    .sort((a, b) => rang[a.lage] - rang[b.lage] || b.serie - a.serie);
}

export interface LageberichtLage {
  /** Lief der Lagebericht heute? */
  gelaufen: boolean;
  /** Hat er die Nachricht auch verschickt? */
  versendet: boolean;
  begonnen_am: string | null;
}

/**
 * Ging der Lagebericht heute raus?
 *
 * "gelaufen" und "versendet" sind zwei Fragen. Ein Lauf, der ok meldet und
 * nichts verschickt hat, ist der stille Fall: Der Zeitplaner meldet gruen,
 * und auf dem Telefon kommt nichts an.
 */
export function lageberichtLage(
  zeilen: LaufZeile[],
  heute: Date,
): LageberichtLage {
  const heuteIso = isoTag(heute);
  const l = jeName(zeilen, "lagebericht").find(
    (z) => z.begonnen_am.slice(0, 10) === heuteIso,
  );
  if (!l) return { gelaufen: false, versendet: false, begonnen_am: null };
  const e = (l.ergebnis ?? {}) as Record<string, unknown>;
  return {
    gelaufen: true,
    versendet: l.ok && e.versendet === true,
    begonnen_am: l.begonnen_am,
  };
}

// ===========================================================================
// Lesen aus der Datenbank
// ===========================================================================
//
// Ab hier wird nur abgefragt und an die Funktionen oben weitergegeben. Der
// Mandant wird nirgends gesetzt -- er kommt aus der Sitzung, und jede
// Tabelle hat RLS.

/** Die Laeufe, die es geben muss. Dieselbe Liste wie unter /laeufe. */
export const ERWARTETE_LAEUFE = [
  "bankabruf",
  "mailabruf",
  "agent",
  "nachfassen",
  "sollstellungen",
  "lagebericht",
] as const;

/**
 * Faengt den Fehler einer einzelnen Kennzahl ab.
 *
 * Wie `behutsam` in lib/lagebericht.ts: Eine Abfrage, die scheitert -- weil
 * eine Migration fehlt oder eine Tabelle leer ist --, darf nicht die ganze
 * Startseite weissen. Der Fehler wird gesammelt und unten auf der Seite
 * genannt, damit er nicht nur still verschwindet.
 */
async function behutsam<T>(
  was: string,
  f: () => Promise<T>,
  standard: T,
): Promise<{ wert: T; fehler: string | null }> {
  try {
    return { wert: await f(), fehler: null };
  } catch (e) {
    return { wert: standard, fehler: `${was}: ${(e as Error).message}` };
  }
}

async function ladeFristen(heute: Date, objekt: string | null): Promise<FristLage[]> {
  const zeilen = await query<FristZeile>(
    `
    SELECT bezeichnung, faellig_am::text, grundlage, betrag::text, haengt_an,
           objekt_id
      FROM frist
     WHERE erledigt_am IS NULL
       -- Eine Frist ohne Objekt gilt fuer den ganzen Mandanten (etwa eine
       -- Steuererklaerung). Sie bleibt also auch in der Objektsicht
       -- stehen: Sie betrifft dieses Haus mit.
       AND ($1::uuid IS NULL OR objekt_id = $1 OR objekt_id IS NULL)
     ORDER BY faellig_am
  `,
    [objekt],
  );
  return fristenLage(zeilen, heute);
}

interface MonatsZeile extends StandZeile {
  mietverhaeltnis_id: string;
}

/**
 * Der laufende Monat.
 *
 * Die Abfrage ist die aus lib/mieter.ts (zahlungsstand), nur ueber alle
 * Mietverhaeltnisse statt eines -- einschliesslich des Flags
 * `ohne_zahlungsdaten`. Der Zusatz `NOT EXISTS (SELECT 1 FROM buchung)`
 * gehoert dazu: Solange gar keine Umsaetze eingelesen sind, ist JEDER Monat
 * unabgeglichen und nicht offen.
 */
async function ladeMonat(
  heute: Date,
  objekt: string | null,
): Promise<{ monat: string; geld: MonatsGeld }> {
  const zeilen = await query<MonatsZeile>(
    `
    SELECT s.mietverhaeltnis_id,
           s.monat::text,
           s.betrag::text  AS soll,
           z.gezahlt::text AS gezahlt,
           z.letzte::text  AS gezahlt_am,
           (o.zahlungsdaten_ab IS NULL
            OR s.monat < date_trunc('month', o.zahlungsdaten_ab)::date
            OR NOT EXISTS (SELECT 1 FROM buchung)) AS ohne_zahlungsdaten
      FROM sollstellung s
      JOIN mietverhaeltnis mv ON mv.id = s.mietverhaeltnis_id
      JOIN einheit e ON e.id = mv.einheit_id
      JOIN objekt  o ON o.id = e.objekt_id
      LEFT JOIN (
            SELECT zz.sollstellung_id,
                   SUM(zz.betrag)     AS gezahlt,
                   MAX(b.buchungstag) AS letzte
              FROM zuordnung zz
              JOIN buchung b ON b.id = zz.buchung_id
             GROUP BY zz.sollstellung_id
      ) z ON z.sollstellung_id = s.id
     WHERE s.monat = date_trunc('month', CURRENT_DATE)::date
       AND ($1::uuid IS NULL OR o.id = $1)
  `,
    [objekt],
  );

  const posten: MonatsPosten[] = zeilen.map((z) => {
    const [j, m] = z.monat.split("-").map(Number);
    const stand = monatsStatus(z, dritterWerktag(j, m), heute);
    return {
      mietverhaeltnis_id: z.mietverhaeltnis_id,
      soll: stand.soll,
      gezahlt: stand.gezahlt,
      status: stand.status,
    };
  });

  return { monat: monatsErster(heute), geld: monatsGeld(posten) };
}

/**
 * Der Cashflow -- und warum er ueber das Konto gefiltert wird.
 *
 * Eine Buchung haengt an einem Konto, und das Konto an einem Objekt
 * (konto.objekt_id). Das ist der einzige belastbare Weg: Ueber die
 * Zuordnung kaeme man nur an die Mieteingaenge heran, nie an die
 * Ausgaben -- und ein Cashflow ohne Ausgaben ist kein Cashflow.
 *
 * Buchungen auf einem Konto ohne Objekt (etwa ein gemeinsames
 * Geschaeftskonto) erscheinen in der Objektsicht NICHT. Sie einem Haus
 * zuzuschlagen waere geraten; sie stillschweigend mitzuzaehlen hiesse,
 * unter der Ueberschrift eines Hauses das Geld eines anderen zu zeigen.
 */
async function ladeCashflow(
  heute: Date,
  objekt: string | null,
  monate = 12,
): Promise<CashflowBalken[]> {
  const zeilen = await query<{
    monat: string;
    ein: number;
    aus: number;
    miete: number;
  }>(
    `
    SELECT to_char(date_trunc('month', b.buchungstag), 'YYYY-MM') AS monat,
           SUM(CASE WHEN b.betrag > 0 THEN  b.betrag ELSE 0 END)::float8 AS ein,
           SUM(CASE WHEN b.betrag < 0 THEN -b.betrag ELSE 0 END)::float8 AS aus,
           SUM(CASE WHEN b.betrag > 0 THEN COALESCE(z.zu, 0) ELSE 0 END)::float8
                                                                   AS miete
      FROM buchung b
      JOIN konto k ON k.id = b.konto_id
      LEFT JOIN (
            SELECT buchung_id, SUM(betrag) AS zu FROM zuordnung GROUP BY buchung_id
      ) z ON z.buchung_id = b.id
     WHERE b.buchungstag >= (date_trunc('month', CURRENT_DATE)
                             - make_interval(months => $2::int - 1))::date
       AND ($1::uuid IS NULL OR k.objekt_id = $1)
     GROUP BY 1
     ORDER BY 1
  `,
    [objekt, monate],
  );
  return cashflowReihe(zeilen, heute, monate);
}

async function ladeLaeufe(): Promise<LaufZeile[]> {
  return query<LaufZeile>(`
    SELECT name, begonnen_am::text, ok, hinweise, ergebnis
      FROM lauf
     WHERE begonnen_am > now() - interval '30 days'
     ORDER BY begonnen_am DESC
     LIMIT 300
  `);
}

export interface UnzugeordnetLage {
  anzahl: number;
  summe: number;
  /** Eingänge, die der Höhe nach eine Monatsmiete sein könnten. */
  anzahlMietgross: number;
  summeMietgross: number;
  /** Eingänge über der höchsten Monatsmiete -- Finanzierung, Einlagen. */
  anzahlGross: number;
  summeGross: number;
  /** Die verwendete Grenze, damit sie auf der Karte genannt werden kann. */
  grenze: number;
}

/**
 * Teilt die Eingänge an der höchsten Monatsmiete.
 *
 * Grund: Auf dem Konto liegen neben Mieten auch die Darlehensauszahlung
 * (2,15 Mio.) und Gesellschaftereinlagen. Zusammengerechnet stand auf der
 * Karte eine Summe von 2,68 Mio. neben dem Satz "jeder einzelne davon kann
 * eine Miete sein". Das ist für 95 Prozent des Betrags falsch -- und eine
 * Karte, die so etwas behauptet, lehrt einen, sie zu überlesen. Genau
 * diese Karte darf man aber nicht überlesen: Ein nicht zugeordneter
 * Eingang ist der Fall, in dem das Geld da ist und die Verwaltung es nicht
 * sieht.
 *
 * Die Grenze ist nicht gewählt, sondern abgeleitet. Ein Betrag über der
 * höchsten vereinbarten Monatsmiete kann keine einzelne Monatsmiete sein.
 * Er kann eine Sammelzahlung mehrerer Monate sein -- darum heisst die
 * Spalte "könnte eine Miete sein" und nicht "ist keine".
 */
export function teileEingaenge(
  zeilen: Array<{ rest: number }>,
  grenze: number,
): UnzugeordnetLage {
  let anzahlMietgross = 0, summeMietgross = 0;
  let anzahlGross = 0, summeGross = 0;
  for (const z of zeilen) {
    // Ohne Grenze (keine Mietverhältnisse) gilt alles als mietgross: Dann
    // ist nichts bekannt, und eine Behauptung wäre schlechter als keine.
    if (grenze > 0 && z.rest > grenze) {
      anzahlGross++;
      summeGross += z.rest;
    } else {
      anzahlMietgross++;
      summeMietgross += z.rest;
    }
  }
  return {
    anzahl: zeilen.length,
    summe: runde(summeMietgross + summeGross),
    anzahlMietgross,
    summeMietgross: runde(summeMietgross),
    anzahlGross,
    summeGross: runde(summeGross),
    grenze: runde(grenze),
  };
}

async function ladeUnzugeordnet(objekt: string | null): Promise<UnzugeordnetLage> {
  const [zeilen, grenze] = await Promise.all([
    query<{ rest: number }>(
      `
      SELECT (b.betrag - COALESCE(z.zu, 0))::float8 AS rest
        FROM buchung b
        JOIN konto k ON k.id = b.konto_id
        LEFT JOIN (
              SELECT buchung_id, SUM(betrag) AS zu FROM zuordnung GROUP BY buchung_id
        ) z ON z.buchung_id = b.id
       WHERE b.betrag > 0
         AND b.einnahme_art IS NULL
         AND b.betrag > COALESCE(z.zu, 0)
         AND ($1::uuid IS NULL OR k.objekt_id = $1)
    `,
      [objekt],
    ),
    hoechsteMonatsmiete(),
  ]);
  return teileEingaenge(
    zeilen.map((z) => ({ rest: Number(z.rest) })),
    grenze,
  );
}

export interface CockpitDaten {
  heute: string;
  fristen: FristLage[];
  monat: { monat: string; geld: MonatsGeld };
  rueckstaende: RueckstandsLage;
  /** Ist das Mahnwesen freigegeben? Ohne Freigabe geht nichts raus. */
  mahnwesenFreigegeben: boolean;
  /** Was auf eine Freigabe wartet -- Entwuerfe und unbeantwortete Vorgaenge. */
  freigaben: { entwuerfe: number; unbeantwortet: number };
  leerstand: LeerstandsLage;
  cashflow: CashflowBalken[];
  /**
   * Soll gegen Ist, zwoelf Monate. Ein Monat ohne Kontodaten ist darin eine
   * Luecke und kein Ist von 0 -- siehe `sollIstReihe` weiter unten.
   */
  sollIst: SollIstPunkt[];
  /** Woraus das gestellte Soll besteht: Kalt, Betriebskosten, Rest. */
  mietstruktur: Mietstruktur;
  automatik: AutomatikPosten[];
  lagebericht: LageberichtLage;
  unzugeordnet: UnzugeordnetLage;
  /** Kennzahlen, die nicht gelesen werden konnten. Gehoert auf die Seite. */
  fehler: string[];
}

const LEER_MONAT: MonatsGeld = {
  anzahl: 0,
  soll: 0,
  bezahlt: 0,
  offen: 0,
  offenBetroffen: 0,
  nochNichtFaellig: 0,
  unabgeglichen: 0,
  unabgeglichenAnzahl: 0,
  belastbar: false,
};

const LEER_RUECKSTAND: RueckstandsLage = {
  zuSchreiben: 0,
  summe: 0,
  beobachten: 0,
  summeBeobachten: 0,
  ungeklaert: 0,
  summeUngeklaert: 0,
};

/** Alles, was das Cockpit braucht -- in einem Durchgang, parallel gelesen. */
/**
 * Wie viel wartet auf eine Freigabe?
 *
 * Das ist die handlungsnaechste Zahl der Startseite: ein Entwurf, der
 * liegen bleibt, ist eine Antwort, die niemand bekommt. Bisher stellte
 * die Freigabeliste ihre Abfragen selbst -- die Zahl stand damit erst
 * unten auf der Seite und nicht oben, wo man sie sucht.
 *
 * Gezaehlt wird in der Datenbank, nicht in der Komponente: Die Liste
 * holt hoechstens 50 Vorgaenge, die Zahl muss alle meinen.
 */
/**
 * Entwuerfe und unbeantwortete Vorgaenge.
 *
 * Ein Vorgang kann an einem Objekt haengen (vorgang.objekt_id), muss
 * aber nicht -- eine Steuerfrage haengt an keinem Haus. Beim Filtern
 * bleiben solche Vorgaenge drin, aus demselben Grund wie bei den
 * Fristen: Sie sind nicht einem anderen Haus zugeordnet, sondern gar
 * keinem, und damit auch die Sache dieses Hauses.
 */
async function ladeFreigabestand(objekt: string | null): Promise<{
  entwuerfe: number;
  unbeantwortet: number;
}> {
  const [e, u] = await Promise.all([
    query<{ n: number }>(
      `SELECT count(*)::int AS n
         FROM nachricht n
         JOIN vorgang v ON v.id = n.vorgang_id
        WHERE n.status = 'entwurf'
          AND ($1::uuid IS NULL OR v.objekt_id = $1 OR v.objekt_id IS NULL)`,
      [objekt],
    ),
    query<{ n: number }>(
      `SELECT count(*)::int AS n
         FROM vorgang v
        WHERE v.status = 'offen'
          AND ($1::uuid IS NULL OR v.objekt_id = $1 OR v.objekt_id IS NULL)
          AND NOT EXISTS (
            SELECT 1 FROM nachricht n
             WHERE n.vorgang_id = v.id
               AND n.status IN ('entwurf','gesendet'))`,
      [objekt],
    ),
  ]);
  return { entwuerfe: e[0]?.n ?? 0, unbeantwortet: u[0]?.n ?? 0 };
}

/**
 * Alle Zahlen des Cockpits -- fuer ein Objekt oder fuer alle.
 *
 * `objekt` ist die Kennung des betrachteten Hauses oder null fuer die
 * Gesamtschau (lib/objektsicht.ts). Jede Abfrage traegt denselben
 * Platzhalter: ($1::uuid IS NULL OR ... = $1). Eine Fassung statt zwei --
 * zwei Fassungen derselben Abfrage laufen auseinander, und dann zeigt
 * die Gesamtschau etwas anderes als die Summe ihrer Teile.
 *
 * Was NICHT nach Objekt getrennt wird, und warum:
 *   - Die Laeufe der Automatik. Der Nachtlauf laeuft fuer den Mandanten,
 *     nicht fuer ein Haus. Ein "Bankabruf des Hauses Westanlage" gibt es
 *     nicht.
 *   - Die Freigabe des Mahnwesens. Ein Schalter fuer den ganzen Mandanten.
 * Beides steht im Cockpit darum mit dem Hinweis, dass es fuer alle
 * Objekte gilt -- unter der Ueberschrift eines Hauses eine Zahl zu
 * zeigen, die ein anderes mitmeint, waere eine falsche Auskunft.
 */
/**
 * Die waehlbaren Zeitraeume der Verlaufsdiagramme, in Monaten.
 *
 * Drei und nicht beliebig viele: Jeder Wert ist eine eigene Abfrage ueber
 * den ganzen Buchungsbestand. Ein freies Feld lade ein, 600 Monate
 * einzutippen, und ein Schieberegler loeste bei jeder Bewegung eine
 * Abfrage aus. Drei Knoepfe beantworten die Frage, die wirklich gestellt
 * wird: das laufende Jahr, zwei Jahre zum Vergleich, drei fuer den
 * Trend.
 */
export const ZEITRAEUME = [12, 24, 36] as const;

/**
 * Wie viele Monate zeigen die Verlaufsdiagramme?
 *
 * Aus der Adresszeile (?monate=24). Alles, was nicht in ZEITRAEUME
 * steht, wird zu 12 -- ein veralteter Verweis oder ein Tippfehler soll
 * ein Cockpit ergeben, kein leeres Diagramm und keinen Fehler.
 */
export function liesMonate(roh: string | string[] | undefined): number {
  const wert = Number(Array.isArray(roh) ? roh[0] : roh);
  return (ZEITRAEUME as readonly number[]).includes(wert) ? wert : 12;
}

export async function ladeCockpit(
  heute = new Date(),
  objekt: string | null = null,
  monate: number = 12,
): Promise<CockpitDaten> {
  const [
    fristen,
    monat,
    stand,
    frei,
    einheiten,
    cashflow,
    sollIst,
    mietstruktur,
    laeufe,
    unzugeordnet,
    freigaben,
  ] = await Promise.all([
    behutsam("Fristen", () => ladeFristen(heute, objekt), [] as FristLage[]),
    behutsam("Laufender Monat", () => ladeMonat(heute, objekt), {
      monat: monatsErster(heute),
      geld: LEER_MONAT,
    }),
    // Zurueckgestellte Faelle zaehlen hier nicht mit: Das Cockpit soll
    // zeigen, was zu tun ist, nicht was schon entschieden wurde. Sie
    // bleiben auf der Mahnseite im eigenen Abschnitt sichtbar.
    behutsam(
      "Rückstände",
      async () => {
        const zurueck = await zurueckgestellteIds(heute);
        return (await mahnstand(heute, objekt)).filter(
          (r) => !zurueck.has(r.mietverhaeltnis_id),
        );
      },
      [] as Rueckstand[],
    ),
    behutsam("Mahnfreigabe", freigabe, null),
    behutsam<{ stand: string; einheiten: EinheitLage[] }>(
      "Leerstand",
      () => verfuegbarkeit(objekt),
      { stand: isoTag(heute), einheiten: [] },
    ),
    behutsam("Cashflow", () => ladeCashflow(heute, objekt, monate), [] as CashflowBalken[]),
    behutsam(
      "Soll/Ist-Verlauf",
      () => ladeSollIst(heute, objekt, monate),
      [] as SollIstPunkt[],
    ),
    behutsam("Mietstruktur", () => ladeMietstruktur(objekt), LEER_MIETSTRUKTUR),
    // Die Laeufe gelten fuer den Mandanten, nicht fuer ein Haus.
    behutsam("Läufe", ladeLaeufe, [] as LaufZeile[]),
    behutsam("Zahlungseingänge", () => ladeUnzugeordnet(objekt), teileEingaenge([], 0)),
    behutsam("Freigaben", () => ladeFreigabestand(objekt), { entwuerfe: 0, unbeantwortet: 0 }),
  ]);

  return {
    heute: isoTag(heute),
    fristen: fristen.wert,
    monat: monat.wert,
    rueckstaende: stand.fehler ? LEER_RUECKSTAND : rueckstandsLage(stand.wert),
    mahnwesenFreigegeben: frei.wert !== null,
    leerstand: leerstandsLage(einheiten.wert.einheiten, heute),
    cashflow: cashflow.wert,
    sollIst: sollIst.wert,
    mietstruktur: mietstruktur.wert,
    automatik: automatikLage(laeufe.wert, ERWARTETE_LAEUFE, heute),
    lagebericht: lageberichtLage(laeufe.wert, heute),
    unzugeordnet: unzugeordnet.wert,
    freigaben: freigaben.wert,
    fehler: [
      fristen.fehler,
      monat.fehler,
      stand.fehler,
      frei.fehler,
      einheiten.fehler,
      cashflow.fehler,
      sollIst.fehler,
      mietstruktur.fehler,
      laeufe.fehler,
      unzugeordnet.fehler,
      freigaben.fehler,
    ].filter((f): f is string => f !== null),
  };
}

// ===========================================================================
// 8. Soll gegen Ist, zwoelf Monate
// ===========================================================================
//
// Die wichtigste bisher fehlende Grafik. Das Cockpit zeigte den laufenden
// Monat und einen Cashflow aus Kontobuchungen -- aber nicht, AB WELCHEM
// MONAT die Zahlungen hinter dem Soll zurueckblieben. Genau das ist die
// Frage, die man einem Mietenbuch stellt.
//
// Und genau hier sitzt die Falle, die diese Datei von Anfang an umgeht:
// **Ein Monat ohne Kontodaten ist kein Monat ohne Zahlung.**
//
// `objekt.zahlungsdaten_ab` (db/023) sagt je Objekt, ab wann Kontoumsaetze
// vorliegen. Ist die Spalte leer, liegen fuer dieses Objekt gar keine vor.
// Vor diesem Zeitpunkt kann die Miete einem Voreigentuemer zugeflossen sein
// oder ueber ein Konto gelaufen sein, das die Verwaltung nicht sieht -- in
// beiden Faellen steht in der Datenbank ein gestelltes Soll ohne Zahlung,
// und das heisst nicht "unbezahlt", sondern "unbekannt". Der Abstand
// zwischen Abrechnungsbeginn und Kontobeginn ist je Mandant und je Objekt
// verschieden und steht nirgends im Quelltext.
//
// Die Bedingung dafuer ist nicht neu erfunden: Es ist woertlich dieselbe,
// die `ladeMonat()` weiter oben in dieser Datei benutzt und die
// `zahlungsstand()` in lib/mieter.ts sowie `ohneZahlungsdaten()` in
// lib/mietenbuch.ts beschreiben --
//
//     zahlungsdaten_ab IS NULL
//     OR monat < date_trunc('month', zahlungsdaten_ab)
//     OR NOT EXISTS (SELECT 1 FROM buchung)
//
// -- nur dass sie hier nicht je Posten entscheidet, sondern das Soll eines
// Monats in zwei Teile trennt: den vergleichbaren und den unbekannten.
//
// Was passiert, wenn man das weglaesst: Die Ist-Linie fiele fuer jeden Monat
// vor dem Beginn der Kontodaten auf Null. Der Verlauf zeigte einen
// Zahlungseinbruch ueber Monate oder Jahre, der nie stattgefunden hat -- und
// am Ende dieser Kette steht ein Mahnschreiben an jemanden, der bezahlt hat.

/** Eine Monatszeile, wie die Abfrage sie liefert -- schon aufgeteilt. */
export interface SollIstZeile {
  /** "YYYY-MM" oder ein ISO-Datum; es zaehlen die ersten sieben Zeichen. */
  monat: string;
  /** Gestelltes Soll des Monats, vollstaendig. */
  soll: number;
  /** Der Teil davon, fuer den keine Kontodaten vorliegen. */
  soll_ohne_daten: number;
  /** Zugeordnete Zahlungen -- nur auf den Teil MIT Kontodaten. */
  ist: number;
}

/** Warum ueber einen Monat nichts gesagt werden kann. */
export type LueckenGrund = "nichts_gestellt" | "ohne_kontodaten";

export interface SollIstPunkt {
  /** "YYYY-MM". */
  monat: string;
  /** Gestelltes Soll, vollstaendig -- auch der unbekannte Teil. */
  soll: number;
  /** Der Teil ohne Kontodaten. Steht in der Tabelle, nie in der Ist-Linie. */
  sollOhneDaten: number;
  /**
   * Der Teil, der sich mit dem Konto vergleichen laesst. `null` heisst: gar
   * keiner -- dann wird auch kein Soll gezeichnet, denn ein Soll ohne
   * vergleichbares Ist liest sich als Rueckstand in voller Hoehe.
   */
  sollVergleichbar: number | null;
  /**
   * Zugeordnete Zahlungen auf den vergleichbaren Teil. `null` heisst: keine
   * Aussage moeglich. **Nicht 0.** Der Unterschied ist der ganze Zweck
   * dieser Datei.
   */
  ist: number | null;
  /** sollVergleichbar - ist. `null`, wenn eine der beiden Zahlen fehlt. */
  rest: number | null;
  /** true = fuer diesen Monat laesst sich nichts sagen. */
  luecke: boolean;
  grund: LueckenGrund | null;
  /**
   * true = ein Teil des Monats hat Kontodaten, ein anderer nicht (zwei
   * Objekte mit verschiedenem Beginn). Der Vergleich gilt dann nur fuer den
   * Teil mit Daten, und die Karte muss das sagen.
   */
  teilweiseOhneDaten: boolean;
}

/**
 * Die eine Entscheidung, auf die es ankommt: Darf ueber diesen Monat
 * ueberhaupt etwas behauptet werden?
 *
 * Absichtlich eine eigene, winzige Funktion -- sie ist die Stelle, an der
 * aus fehlenden Daten ein Rueckstand werden koennte, und sie hat einen
 * eigenen Test.
 */
export function lueckenGrund(
  soll: number,
  sollOhneDaten: number,
): LueckenGrund | null {
  const s = Number(soll);
  const ohne = Number(sollOhneDaten);
  if (!Number.isFinite(s) || !(s > 0)) return "nichts_gestellt";
  if (!Number.isFinite(ohne)) return "ohne_kontodaten";
  if (!(runde(s - ohne) > 0)) return "ohne_kontodaten";
  return null;
}

/**
 * Macht aus den vorhandenen Monaten eine lueckenlose Reihe von Punkten.
 *
 * Dieselbe Mechanik wie `cashflowReihe` -- ein Monat, den die Abfrage nicht
 * geliefert hat, fehlt sonst im Bild, und die Balken ruecken zusammen.
 * Anders als dort wird hier aber nicht auf 0 aufgefuellt: Ein Monat ohne
 * Sollstellungen bekommt `ist: null` und den Grund "nichts_gestellt".
 */
export function sollIstReihe(
  zeilen: SollIstZeile[],
  bis: Date,
  monate = 12,
): SollIstPunkt[] {
  const nach = new Map(zeilen.map((z) => [z.monat.slice(0, 7), z]));
  const aus: SollIstPunkt[] = [];

  for (let i = monate - 1; i >= 0; i--) {
    const d = plusMonate(
      new Date(Date.UTC(bis.getUTCFullYear(), bis.getUTCMonth(), 1)),
      -i,
    );
    const schluessel = monatsErster(d).slice(0, 7);
    const z = nach.get(schluessel);

    const sichere = (w: unknown) => {
      const n = Number(w ?? 0);
      return Number.isFinite(n) ? runde(n) : 0;
    };
    const soll = sichere(z?.soll);
    const sollOhneDaten = Math.min(soll, Math.max(0, sichere(z?.soll_ohne_daten)));
    const grund = lueckenGrund(soll, sollOhneDaten);

    if (grund !== null) {
      aus.push({
        monat: schluessel,
        soll,
        sollOhneDaten,
        sollVergleichbar: null,
        ist: null,
        rest: null,
        luecke: true,
        grund,
        teilweiseOhneDaten: sollOhneDaten > 0 && soll > 0,
      });
      continue;
    }

    const vergleichbar = runde(soll - sollOhneDaten);
    // Nicht gedeckelt: Ein Ist ueber dem Soll waere eine Ueberdeckung, und
    // die gehoert gesehen. Haette man sie auf das Soll geklemmt, verschwaende
    // eine doppelt zugeordnete Buchung lautlos aus dem Bild.
    const ist = sichere(z?.ist);
    aus.push({
      monat: schluessel,
      soll,
      sollOhneDaten,
      sollVergleichbar: vergleichbar,
      ist,
      rest: runde(vergleichbar - ist),
      luecke: false,
      grund: null,
      teilweiseOhneDaten: sollOhneDaten > 0,
    });
  }

  return aus;
}

export interface SollIstLage {
  monate: number;
  /** Monate, ueber die sich etwas sagen laesst. */
  belastbar: number;
  luecken: number;
  summeVergleichbar: number;
  summeIst: number;
  /** Nur aus Monaten MIT Daten. Wird nie mit `summeOhneDaten` addiert. */
  summeRest: number;
  summeOhneDaten: number;
  monateMitRest: number;
  /**
   * Der erste Monat der Reihe, in dem das Ist hinter dem Soll zurueckblieb.
   * `null` = kein solcher Monat, oder keine Aussage moeglich. Das ist die
   * Antwort auf "ab wann?" -- und sie steht nur da, wenn es Daten gibt.
   */
  abMonat: string | null;
}

/**
 * Fasst die Reihe zusammen.
 *
 * Die Schwelle von einem Euro ist dieselbe wie in `monatsStatus()`: Unter
 * einem Euro ist das Rundung aus anteiligen Monaten und kein Rueckstand.
 */
export function sollIstLage(reihe: SollIstPunkt[], schwelle = 1): SollIstLage {
  let belastbar = 0;
  let summeVergleichbar = 0;
  let summeIst = 0;
  let summeRest = 0;
  let summeOhneDaten = 0;
  let monateMitRest = 0;
  let abMonat: string | null = null;

  for (const p of reihe) {
    summeOhneDaten += p.sollOhneDaten;
    if (p.luecke || p.sollVergleichbar === null || p.ist === null) continue;
    belastbar++;
    summeVergleichbar += p.sollVergleichbar;
    summeIst += p.ist;
    const rest = p.rest ?? 0;
    if (rest >= schwelle) {
      summeRest += rest;
      monateMitRest++;
      if (abMonat === null) abMonat = p.monat;
    }
  }

  return {
    monate: reihe.length,
    belastbar,
    luecken: reihe.filter((p) => p.luecke).length,
    summeVergleichbar: runde(summeVergleichbar),
    summeIst: runde(summeIst),
    summeRest: runde(summeRest),
    summeOhneDaten: runde(summeOhneDaten),
    monateMitRest,
    abMonat,
  };
}

/**
 * Liest das Soll und das zugeordnete Ist der letzten zwoelf Monate.
 *
 * Die Bedingung fuer "ohne Kontodaten" steht hier woertlich so, wie sie
 * `ladeMonat()` weiter oben und `zahlungsstand()` in lib/mieter.ts benutzen.
 * Sie wird nicht nachgebaut, sondern uebernommen -- zwei Fassungen davon
 * laufen auseinander, und dann mahnt die eine, was die andere entschuldigt.
 */
async function ladeSollIst(
  heute: Date,
  objekt: string | null,
  monate = 12,
): Promise<SollIstPunkt[]> {
  const zeilen = await query<{
    monat: string;
    soll: number;
    soll_ohne_daten: number;
    ist: number;
  }>(
    `
    WITH posten AS (
      SELECT to_char(s.monat, 'YYYY-MM')   AS monat,
             s.betrag::float8              AS soll,
             COALESCE(z.gezahlt, 0)::float8 AS gezahlt,
             (o.zahlungsdaten_ab IS NULL
              OR s.monat < date_trunc('month', o.zahlungsdaten_ab)::date
              OR NOT EXISTS (SELECT 1 FROM buchung)) AS ohne_zahlungsdaten
        FROM sollstellung s
        JOIN mietverhaeltnis mv ON mv.id = s.mietverhaeltnis_id
        JOIN einheit e ON e.id = mv.einheit_id
        JOIN objekt  o ON o.id = e.objekt_id
        LEFT JOIN (
              SELECT zz.sollstellung_id, SUM(zz.betrag) AS gezahlt
                FROM zuordnung zz
               GROUP BY zz.sollstellung_id
        ) z ON z.sollstellung_id = s.id
       WHERE s.monat >= (date_trunc('month', CURRENT_DATE)
                         - make_interval(months => $2::int - 1))::date
         AND s.monat <= date_trunc('month', CURRENT_DATE)::date
         AND ($1::uuid IS NULL OR o.id = $1)
    )
    SELECT monat,
           SUM(soll)::float8 AS soll,
           SUM(CASE WHEN ohne_zahlungsdaten THEN soll ELSE 0 END)::float8
                             AS soll_ohne_daten,
           SUM(CASE WHEN ohne_zahlungsdaten THEN 0 ELSE gezahlt END)::float8
                             AS ist
      FROM posten
     GROUP BY monat
     ORDER BY monat
  `,
    [objekt, monate],
  );

  return sollIstReihe(
    zeilen.map((z) => ({
      monat: z.monat,
      soll: Number(z.soll),
      soll_ohne_daten: Number(z.soll_ohne_daten),
      ist: Number(z.ist),
    })),
    heute,
    monate,
  );
}

// ===========================================================================
// 9. Mietstruktur -- woraus das Soll besteht
// ===========================================================================
//
// Eine Inklusivmiete -- ein Betrag, alles inbegriffen, ohne getrennte
// Kaltmiete -- ist in WG- und moeblierten Bestaenden kein Sonderfall, sondern
// haeufig die Mehrheit. Dieser Teil **darf nie in die Kaltmiete gerechnet
// werden**: Sonst stuende auf der Karte eine Kaltmietensumme, die es nicht
// gibt, und jede Rendite- und Nebenkostenrechnung, die darauf aufbaut, ist
// falsch. Genau diese Annahme hat im Mieterbereich ein Jahr lang dazu
// gefuehrt, dass Mieter mit Inklusivmiete "Kaltmiete —" sahen statt ihrer
// Miete (lib/mieter.ts). Wie viele es sind, zaehlt die Funktion aus den
// Daten; im Quelltext steht keine Zahl dazu.
//
// Er bekommt darum ein eigenes Segment: "ohne Aufteilung". Darin stehen drei
// verschiedene Dinge, und die Karte benennt sie einzeln:
//   - Inklusivmieten (keine getrennte Kaltmiete hinterlegt),
//   - Moeblierungszuschlaege (im Soll, aber weder Kalt noch Betriebskosten),
//   - anteilige Monate (Ein- oder Auszug mitten im Monat; dort ist jede
//     Aufteilung erfunden -- dieselbe Regel wie in lib/mietenbuch.ts, wo
//     `kaltmiete` nur bei einem vollen Monat durchgereicht wird).

export interface MietstrukturZeile {
  mietverhaeltnis_id: string;
  /** "YYYY-MM". */
  monat: string;
  /** Betrag der Sollstellung -- gestellt ist gestellt. */
  soll: number;
  kaltmiete: number | null;
  nebenkosten: number | null;
  /** Summe laut Vertrag bzw. Anpassung. Weicht sie ab, ist es anteilig. */
  vertragssumme: number | null;
}

export interface MietStufe {
  bezeichnung: string;
  von: number;
  /** `null` = offene Spanne nach oben. */
  bis: number | null;
  anzahl: number;
  summe: number;
}

export interface Mietstruktur {
  /** Der Monat, aus dem die Zahlen stammen. `null` = keine Sollstellungen. */
  monat: string | null;
  anzahl: number;
  soll: number;
  kalt: number;
  nebenkosten: number;
  /** Soll minus Kalt minus Betriebskosten -- der Rest, exakt. */
  ohneAufteilung: number;
  anzahlAufgeteilt: number;
  /** Ohne getrennte Kaltmiete im Vertrag. */
  anzahlInklusiv: number;
  /** Soll weicht von der Vertragssumme ab: anteiliger Monat. */
  anzahlAnteilig: number;
  /** Kalt + Betriebskosten waeren hoeher als das gestellte Soll. */
  anzahlWidersprechend: number;
  stufen: MietStufe[];
}

/**
 * Verteilung der Mietverhaeltnisse nach Hoehe des gestellten Solls.
 *
 * Die Stufenbreite steht **nicht** im Quelltext, sondern kommt aus den
 * Daten: `lesbareStufe()` rundet `max / zielStufen` auf 1, 2, 2,5 oder 5 mal
 * eine Zehnerpotenz. Der Grund ist nicht Schoenheit, sondern dass diese
 * Anwendung mehreren Verwaltern dient:
 *
 *   - Einzelzimmer um 400 EUR bekommen 100er-Stufen,
 *   - Wohnungen um 1.200 EUR bekommen 200er-Stufen,
 *   - ein Gewerbeobjekt von 80.000 EUR bekommt 20.000er-Stufen.
 *
 * Eine feste Leiter ("bis 600 -> 100er") ist auf einen Bestand geeicht. Sie
 * faellt beim naechsten Kunden auf, und dort als unbrauchbares Diagramm:
 * 80 Saeulen oder eine. Niemand aendert dafuer eine Zahl im Quelltext.
 */
export function stufenVerteilung(
  betraege: number[],
  zielStufen = 6,
): MietStufe[] {
  const sicher = betraege
    .map((b) => Number(b))
    .filter((b) => Number.isFinite(b) && b > 0);
  if (sicher.length === 0) return [];

  const max = sicher.reduce((m, b) => Math.max(m, b), 0);
  const ziel = Math.max(1, Math.floor(zielStufen));
  // Der zweite Versuch faengt den Fall ab, in dem max/ziel so klein wird,
  // dass die Rundung 0 ergibt -- eine Breite von 0 waere eine Division
  // durch Null in der Einordnung.
  const breite = lesbareStufe(max / ziel) || lesbareStufe(max) || 1;
  // Das Epsilon verhindert, dass aus 600/100 = 5,999999999 sieben Stufen
  // werden, von denen die letzte leer bleibt.
  const anzahlStufen = Math.max(1, Math.ceil(max / breite - 1e-9));

  /** Ohne Intl, damit die Beschriftung nicht an der Laufzeitumgebung haengt. */
  const g = (n: number) => String(runde(n)).replace(".", ",");

  const stufen: MietStufe[] = [];
  for (let i = 0; i < anzahlStufen; i++) {
    const von = runde(i * breite);
    const bis = runde((i + 1) * breite);
    stufen.push({
      bezeichnung: i === 0 ? `bis ${g(bis)} €` : `${g(von)}–${g(bis)} €`,
      von,
      bis,
      anzahl: 0,
      summe: 0,
    });
  }

  for (const b of sicher) {
    // Der Hoechstwert liegt genau auf einer Stufengrenze und faellt sonst in
    // eine Stufe, die es nicht gibt.
    const i = Math.min(anzahlStufen - 1, Math.floor(b / breite));
    stufen[i].anzahl++;
    stufen[i].summe = runde(stufen[i].summe + b);
  }

  return stufen;
}

/**
 * Teilt das gestellte Soll in Kaltmiete, Betriebskosten und den Rest.
 *
 * Aufgeteilt wird nur, wenn beides zutrifft:
 *   1. im Vertrag steht eine getrennte Kaltmiete, und
 *   2. das gestellte Soll entspricht der Vertragssumme auf den Cent.
 *
 * Punkt 2 ist die Regel aus lib/mietenbuch.ts: Bei einem anteiligen Betrag
 * waere jede Aufteilung erfunden -- aus einem halben Monat wuerde sonst eine
 * ganze Kaltmiete.
 *
 * `ohneAufteilung` wird als Rest gerechnet und nicht aufsummiert. Damit
 * ergeben die drei Segmente **immer genau** das Soll, auf den Cent. Rechnete
 * man es als Summe der Einzelposten, fehlte bei einem Rundungsfehler ein
 * Betrag im Bild, und niemand wuesste, welcher.
 */
export function mietstruktur(zeilen: MietstrukturZeile[]): Mietstruktur {
  let soll = 0;
  let kalt = 0;
  let nebenkosten = 0;
  let anzahlAufgeteilt = 0;
  let anzahlInklusiv = 0;
  let anzahlAnteilig = 0;
  let anzahlWidersprechend = 0;

  const zahl = (w: number | null): number | null => {
    if (w === null || w === undefined) return null;
    const n = Number(w);
    return Number.isFinite(n) ? n : null;
  };

  for (const z of zeilen) {
    const s = zahl(z.soll) ?? 0;
    if (!(s > 0)) continue;
    soll += s;

    const k = zahl(z.kaltmiete);
    const n = zahl(z.nebenkosten) ?? 0;
    const vertrag = zahl(z.vertragssumme);

    if (k === null) {
      // Inklusivmiete: ein Betrag, alles drin. Keine Kaltmiete zu erfinden
      // ist hier die ganze Aufgabe.
      anzahlInklusiv++;
      continue;
    }
    if (vertrag === null || Math.abs(runde(s - vertrag)) >= 0.01) {
      anzahlAnteilig++;
      continue;
    }
    if (runde(k + n) > runde(s) + 0.005) {
      // Widerspruch in den Stammdaten. Nicht aufteilen und nicht klemmen:
      // geklemmt saehe die Karte richtig aus, und der Fehler bliebe.
      anzahlWidersprechend++;
      continue;
    }
    kalt += k;
    nebenkosten += n;
    anzahlAufgeteilt++;
  }

  const sollRund = runde(soll);
  const kaltRund = runde(kalt);
  const nkRund = runde(nebenkosten);

  return {
    monat: zeilen[0]?.monat.slice(0, 7) ?? null,
    anzahl: zeilen.filter((z) => (Number(z.soll) || 0) > 0).length,
    soll: sollRund,
    kalt: kaltRund,
    nebenkosten: nkRund,
    ohneAufteilung: runde(sollRund - kaltRund - nkRund),
    anzahlAufgeteilt,
    anzahlInklusiv,
    anzahlAnteilig,
    anzahlWidersprechend,
    stufen: stufenVerteilung(zeilen.map((z) => Number(z.soll))),
  };
}

export const LEER_MIETSTRUKTUR: Mietstruktur = {
  monat: null,
  anzahl: 0,
  soll: 0,
  kalt: 0,
  nebenkosten: 0,
  ohneAufteilung: 0,
  anzahlAufgeteilt: 0,
  anzahlInklusiv: 0,
  anzahlAnteilig: 0,
  anzahlWidersprechend: 0,
  stufen: [],
};

/**
 * Liest die Posten des zuletzt gestellten Monats.
 *
 * Nicht `CURRENT_DATE`, sondern der jüngste Monat MIT Sollstellungen: Am
 * Ersten eines Monats hat der Nachtlauf noch nichts erzeugt, und eine Karte,
 * die an diesem Tag leer ist, haelt man fuer kaputt. Welcher Monat es war,
 * steht auf der Karte.
 *
 * Die Mietposten kommen aus derselben Reihenfolge wie in lib/rueckstaende.ts
 * (`monatsmieten`) und db/022 (`miete_am`): juengste Anpassung mit
 * `gilt_ab <= Monatsanfang`, sonst die Werte am Mietverhaeltnis. Gegen den
 * Monatsersten verglichen und nicht gegen heute -- sonst bekaeme jeder Monat
 * den heutigen Betrag.
 *
 * `to_jsonb(mv) ->> ...` fuer `gesamtmiete` und `moeblierungszuschlag`: Beide
 * Spalten kommen erst aus db/017, und dieselbe Vorsicht steht schon in
 * lib/rueckstaende.ts.
 */
async function ladeMietstruktur(objekt: string | null): Promise<Mietstruktur> {
  const zeilen = await query<{
    mietverhaeltnis_id: string;
    monat: string;
    soll: number;
    kaltmiete: number | null;
    nebenkosten: number | null;
    vertragssumme: number | null;
  }>(
    `
    WITH ziel AS (
      /* Der Zielmonat wird im Ausschnitt gesucht, nicht im Ganzen: Sonst
         koennte ein Haus, fuer das der Nachtlauf schon gestellt hat,
         den Monat eines anderen bestimmen -- und dessen Karte waere
         leer, obwohl Sollstellungen vorliegen. */
      SELECT MAX(s2.monat) AS monat
        FROM sollstellung s2
        JOIN mietverhaeltnis mv2 ON mv2.id = s2.mietverhaeltnis_id
        JOIN einheit e2 ON e2.id = mv2.einheit_id
       WHERE s2.monat <= date_trunc('month', CURRENT_DATE)::date
         AND ($1::uuid IS NULL OR e2.objekt_id = $1)
    )
    SELECT s.mietverhaeltnis_id,
           to_char(s.monat, 'YYYY-MM') AS monat,
           s.betrag::float8            AS soll,
           v.kaltmiete::float8         AS kaltmiete,
           v.nebenkosten::float8       AS nebenkosten,
           v.vertragssumme::float8     AS vertragssumme
      FROM sollstellung s
      JOIN ziel ON ziel.monat = s.monat
      JOIN mietverhaeltnis mv ON mv.id = s.mietverhaeltnis_id
      JOIN einheit e ON e.id = mv.einheit_id
      CROSS JOIN LATERAL (
        SELECT p.kaltmiete,
               p.nebenkosten,
               COALESCE(
                 NULLIF(p.gesamtmiete, 0),
                 COALESCE(p.kaltmiete, 0)
                   + COALESCE(p.nebenkosten, 0)
                   + COALESCE(p.moeblierung, 0)
               ) AS vertragssumme
          FROM (
            (
              SELECT a.kaltmiete, a.nebenkosten,
                     a.moeblierungszuschlag AS moeblierung, a.gesamtmiete
                FROM mietanpassung a
               WHERE a.mietverhaeltnis_id = mv.id
                 AND a.gilt_ab <= s.monat
               ORDER BY a.gilt_ab DESC
               LIMIT 1
            )
            UNION ALL
            (
              SELECT mv.kaltmiete, mv.nebenkosten,
                     (to_jsonb(mv) ->> 'moeblierungszuschlag')::numeric,
                     (to_jsonb(mv) ->> 'gesamtmiete')::numeric
               WHERE NOT EXISTS (
                     SELECT 1 FROM mietanpassung a2
                      WHERE a2.mietverhaeltnis_id = mv.id
                        AND a2.gilt_ab <= s.monat)
            )
          ) p
      ) v
     WHERE s.betrag > 0
       AND ($1::uuid IS NULL OR e.objekt_id = $1)
     ORDER BY s.betrag DESC
  `,
    [objekt],
  );

  return mietstruktur(
    zeilen.map((z) => ({
      mietverhaeltnis_id: z.mietverhaeltnis_id,
      monat: z.monat,
      soll: Number(z.soll),
      kaltmiete: z.kaltmiete === null ? null : Number(z.kaltmiete),
      nebenkosten: z.nebenkosten === null ? null : Number(z.nebenkosten),
      vertragssumme: z.vertragssumme === null ? null : Number(z.vertragssumme),
    })),
  );
}
