import { pool, one } from "./db";
import { verschluessele, entschluessele, schluesselVorhanden } from "./fints/geheimnis";

/**
 * Systemeinstellungen: in der Verwaltung änderbar statt in der .env.
 *
 * Stephan am 01.12.2026: "Die Verwaltungssoftware muss sich auch komplett
 * selbst verwalten können. Alle Einstellungen müssen dort anpassbar sein
 * und nicht über Claude."
 *
 * WIE ES WIRKT
 *
 * Der übrige Code liest seine Werte weiter aus process.env -- an rund
 * vierzig Stellen, geprüft und getestet. Statt das alles umzubauen, legt
 * diese Datei die Werte aus der Datenbank DARÜBER:
 *
 *   - beim Start (instrumentation.ts -> ladeInsUmfeld)
 *   - sofort nach jeder Änderung (speichereEinstellung)
 *
 * Ein Wert in der Datenbank schlägt den Wert aus der .env. Wird er in der
 * Verwaltung entfernt, gilt wieder der aus der .env -- deshalb merkt sich
 * URSPRUNG, was beim Start dort stand.
 *
 * Damit das trägt, darf kein Code einen dieser Werte beim Laden der Datei
 * festhalten (const X = process.env.X auf oberster Ebene). Die drei Stellen,
 * die das taten (Absender in versand, mahnablauf, vorgangsvorschlag), lesen
 * seit 01.12.2026 bei jedem Aufruf; tests/einstellungen.test.ts wacht
 * darüber.
 *
 * WAS NICHT HIER STEHT
 *
 * DATABASE_URL, Datenbankpasswörter, SITZUNG_GEHEIMNIS, die beiden
 * Schlüssel der offenen Schnittstellen und FINTS_SCHLUESSEL. Das sind die
 * Werte, ohne die die Anwendung gar nicht erst bis zur Datenbank kommt --
 * oder mit denen die geheimen Werte hier verschlüsselt sind. Ein
 * Hauptschlüssel, der in der Tabelle liegt, die er schützt, schützt nichts.
 */

export type Feldart = "text" | "email" | "emails" | "zahl" | "geheim";

export interface Einstellung {
  schluessel: string;
  gruppe: string;
  label: string;
  art: Feldart;
  beschreibung: string;
  /** Vorgabe der Anwendung, wenn weder Datenbank noch .env etwas sagen. */
  vorgabe?: string;
}

export const EINSTELLUNGEN: Einstellung[] = [
  // --- Empfang ---------------------------------------------------------
  { schluessel: "IMAP_HOST", gruppe: "Postfach (Empfang)", label: "Server", art: "text",
    beschreibung: "Aus diesem Postfach holt die Verwaltung neue Mails, z. B. imap.gmx.net." },
  { schluessel: "IMAP_PORT", gruppe: "Postfach (Empfang)", label: "Port", art: "zahl",
    beschreibung: "Meist 993.", vorgabe: "993" },
  { schluessel: "IMAP_BENUTZER", gruppe: "Postfach (Empfang)", label: "Benutzer", art: "text",
    beschreibung: "Die Adresse des Postfachs." },
  { schluessel: "IMAP_PASSWORT", gruppe: "Postfach (Empfang)", label: "Passwort", art: "geheim",
    beschreibung: "Bei GMX ein App-Passwort, nicht das Kontopasswort." },
  { schluessel: "IMAP_ERSTABRUF_TAGE", gruppe: "Postfach (Empfang)", label: "Erster Abruf: Tage zurück", art: "zahl",
    beschreibung: "Nur beim allerersten Abruf eines Postfachs: wie viele Tage er zurückgreift (höchstens 60). Leer = nur Mails, die ab dann eingehen." },

  // --- Versand ---------------------------------------------------------
  { schluessel: "ABSENDER_EMAIL", gruppe: "Versand", label: "Absenderadresse", art: "email",
    beschreibung: "Von dieser Adresse gehen freigegebene Mails raus.", vorgabe: "verwaltung@stig-immobilien.de" },
  { schluessel: "ABSENDER_NAME", gruppe: "Versand", label: "Absendername", art: "text",
    beschreibung: "So steht der Absender beim Empfänger.", vorgabe: "STIG Immobilien" },
  { schluessel: "RESEND_API_KEY", gruppe: "Versand", label: "Resend-Schlüssel", art: "geheim",
    beschreibung: "Hat Vorrang vor SMTP. Ohne Resend und SMTP geht nichts raus." },
  { schluessel: "SMTP_HOST", gruppe: "Versand", label: "SMTP-Server", art: "text",
    beschreibung: "Nur ohne Resend, z. B. mail.gmx.net." },
  { schluessel: "SMTP_PORT", gruppe: "Versand", label: "SMTP-Port", art: "zahl",
    beschreibung: "Meist 587.", vorgabe: "587" },
  { schluessel: "SMTP_BENUTZER", gruppe: "Versand", label: "SMTP-Benutzer", art: "text", beschreibung: "" },
  { schluessel: "SMTP_PASSWORT", gruppe: "Versand", label: "SMTP-Passwort", art: "geheim", beschreibung: "" },
  { schluessel: "VERSAND_KOPIE", gruppe: "Versand", label: "Stille Kopie (Vorgabe)", art: "email",
    beschreibung: "Bekommt eine Blindkopie jeder Mail, solange unter Weisungen nichts anderes steht." },

  // --- Berichte --------------------------------------------------------
  { schluessel: "LAGEBERICHT_AN", gruppe: "Berichte", label: "Lagebericht an", art: "emails",
    beschreibung: "Der tägliche Bericht über Fristen, Rückstände und was die Automatik getan hat." },

  // --- KI --------------------------------------------------------------
  { schluessel: "ANTHROPIC_API_KEY", gruppe: "KI", label: "Schlüssel der Verwaltung", art: "geheim",
    beschreibung: "Für Entwürfe, Assistent und Posteingang." },
  { schluessel: "AGENT_MODELL", gruppe: "KI", label: "Modell", art: "text",
    beschreibung: "Leer = Vorgabe der Anwendung." },
  { schluessel: "ANTHROPIC_API_KEY_OEFFENTLICH", gruppe: "KI", label: "Schlüssel der Website", art: "geheim",
    beschreibung: "Eigener Schlüssel mit eigenem Ausgabenlimit für den Assistenten auf der öffentlichen Seite." },
  { schluessel: "ASSISTENT_MODELL", gruppe: "KI", label: "Modell der Website", art: "text",
    beschreibung: "Leer = Vorgabe der Anwendung." },

  // --- Posteingang -----------------------------------------------------
  { schluessel: "POST_ABSENDER", gruppe: "Posteingang", label: "Wer an post@ weiterleiten darf", art: "emails",
    beschreibung: "Nur Mails von diesen Adressen kommen in den Posteingang. Leer = niemand (nur Hochladen)." },
  { schluessel: "POST_WEITERLEITEN_AN", gruppe: "Posteingang", label: "Erlaubte Weiterleitungsziele", art: "emails",
    beschreibung: "An diese Adressen darf die KI vorschlagen weiterzuleiten, z. B. Steuerberater und Anwalt." },

  // --- Weiterentwicklung -----------------------------------------------
  { schluessel: "GITHUB_TOKEN", gruppe: "Weiterentwicklung", label: "GitHub-Zugang", art: "geheim",
    beschreibung: "Feingranularer Token nur für das Verwaltungs-Repository: Issues, Pull Requests, Inhalte lesen/schreiben." },
  { schluessel: "GITHUB_REPO", gruppe: "Weiterentwicklung", label: "Repository", art: "text",
    beschreibung: "besitzer/name", vorgabe: "stephanhofmann1/stig-verwaltung" },

  // --- WhatsApp (09.12.2026, lib/whatsapp.ts) ---------------------------
  { schluessel: "WHATSAPP_NUMMER", gruppe: "WhatsApp", label: "WhatsApp-Nummer", art: "text",
    beschreibung: "Für die wa.me-Links in Antworten an Interessenten, nur Ziffern mit Ländervorwahl." },
  { schluessel: "WHATSAPP_TELEFON_ID", gruppe: "WhatsApp", label: "Telefonnummer-ID", art: "text",
    beschreibung: "Aus Meta › WhatsApp › API-Einrichtung (Phone number ID) – nicht die Nummer selbst." },
  { schluessel: "WHATSAPP_TOKEN", gruppe: "WhatsApp", label: "Zugangsschlüssel", art: "geheim",
    beschreibung: "Dauerhafter Schlüssel eines Systembenutzers im Meta-Unternehmenskonto. Der Testschlüssel läuft nach 24 Stunden ab." },
  { schluessel: "WHATSAPP_APP_GEHEIMNIS", gruppe: "WhatsApp", label: "App-Geheimschlüssel", art: "geheim",
    beschreibung: "Aus Meta › App-Einstellungen › Allgemein. Damit prüft das Portal, dass Nachrichten wirklich von Meta kommen." },
  { schluessel: "WHATSAPP_PRUEFWORT", gruppe: "WhatsApp", label: "Prüfwort für den Webhook", art: "geheim",
    beschreibung: "Frei gewählt. Dasselbe Wort bei Meta unter Webhooks als „Verify token“ eintragen; Adresse: https://stig-immobilien.de/api/whatsapp/webhook" },
  { schluessel: "WHATSAPP_API_VERSION", gruppe: "WhatsApp", label: "Version der Schnittstelle", art: "text",
    beschreibung: "Leer = Vorgabe der Anwendung.", vorgabe: "v25.0" },
];

const NACH_SCHLUESSEL = new Map(EINSTELLUNGEN.map((e) => [e.schluessel, e]));

export function istEinstellung(k: string): boolean {
  return NACH_SCHLUESSEL.has(k);
}

/** Was beim Start in der Umgebung stand -- die Rückfallebene. */
const URSPRUNG = new Map<string, string | undefined>();
let ursprungGemerkt = false;

function merkeUrsprung() {
  if (ursprungGemerkt) return;
  for (const e of EINSTELLUNGEN) URSPRUNG.set(e.schluessel, process.env[e.schluessel]);
  ursprungGemerkt = true;
}

/** Herkunft eines Werts, wie die Seite sie zeigt. */
export type Quelle = "verwaltung" | "server" | "vorgabe" | "leer";

// ---------------------------------------------------------------------------
// Prüfen
// ---------------------------------------------------------------------------

const EMAIL = /^[^\s@<>(),;:]+@[^\s@<>(),;:]+\.[^\s@<>(),;:]{2,}$/;

export type Pruefung = { ok: true; wert: string } | { ok: false; fehler: string };

/**
 * Prüft einen Wert, bevor er gilt.
 *
 * Streng, weil ein falscher Wert hier still wirkt: Eine Empfängerliste
 * mit Tippfehler verschickt den Lagebericht an niemanden, ein Port "993 "
 * lässt den Abruf jede Nacht scheitern.
 */
export function pruefeWert(e: Einstellung, roh: string): Pruefung {
  const wert = String(roh ?? "").replace(/[\u0000-\u001f\u007f]/g, "").trim();
  if (wert === "") return { ok: false, fehler: "Leer. Zum Entfernen den Knopf „Entfernen“ nehmen." };
  if (wert.length > 2000) return { ok: false, fehler: "Zu lang." };
  switch (e.art) {
    case "zahl":
      return /^\d{1,6}$/.test(wert) ? { ok: true, wert } : { ok: false, fehler: "Nur Ziffern." };
    case "email":
      return EMAIL.test(wert) ? { ok: true, wert } : { ok: false, fehler: "Keine gültige Mailadresse." };
    case "emails": {
      const liste = wert.split(/[,;\s]+/).filter(Boolean);
      const falsch = liste.find((x) => !EMAIL.test(x));
      return falsch
        ? { ok: false, fehler: `Keine gültige Mailadresse: ${falsch}` }
        : { ok: true, wert: liste.join(",") };
    }
    default:
      return { ok: true, wert };
  }
}

// ---------------------------------------------------------------------------
// Laden und Anwenden
// ---------------------------------------------------------------------------

interface Zeile {
  schluessel: string;
  wert: string | null;
  wert_geheim: Buffer | null;
  geaendert_von: string;
  geaendert_am: string;
}

/**
 * Liest alle Werte aus der Datenbank und legt sie über process.env.
 *
 * Läuft ohne Mandanten (pool direkt): beim Start gibt es keine Sitzung,
 * und die Tabelle hat keine Zeilensicherheit (db/040). Scheitert das
 * Lesen -- Datenbank noch nicht da, Tabelle noch nicht migriert --, bleibt
 * es bei der .env. Ein Start soll an Einstellungen nicht hängen.
 */
export async function ladeInsUmfeld(): Promise<{ geladen: number; fehler?: string }> {
  merkeUrsprung();
  let zeilen: Zeile[];
  try {
    zeilen = (await pool.query<Zeile>(`SELECT schluessel, wert, wert_geheim, geaendert_von, geaendert_am::text FROM systemeinstellung`)).rows;
  } catch (e) {
    return { geladen: 0, fehler: (e as Error).message };
  }
  let n = 0;
  for (const z of zeilen) {
    if (!istEinstellung(z.schluessel)) continue;
    const w = lesbar(z);
    if (w === null) continue;
    process.env[z.schluessel] = w;
    n++;
  }
  return { geladen: n };
}

function lesbar(z: Zeile): string | null {
  if (z.wert !== null) return z.wert;
  if (!z.wert_geheim) return null;
  try {
    return entschluessele(z.wert_geheim);
  } catch {
    // Schlüssel gewechselt oder Zeile beschädigt: Dann gilt die .env --
    // besser als ein falscher Wert.
    return null;
  }
}

function setzeUmfeld(k: string, w: string | null) {
  merkeUrsprung();
  if (w !== null) {
    process.env[k] = w;
    return;
  }
  const alt = URSPRUNG.get(k);
  if (alt === undefined) delete process.env[k];
  else process.env[k] = alt;
}

// ---------------------------------------------------------------------------
// Wer darf
// ---------------------------------------------------------------------------

/**
 * Nur der Betreiber ändert Systemeinstellungen (db/040). Gelesen über die
 * Sitzung des Anfragenden -- die Policy auf mandant gibt nur die eigene
 * Zeile heraus.
 */
export async function istBetreiber(): Promise<boolean> {
  const z = await one<{ betreiber: boolean }>(`SELECT betreiber FROM mandant`);
  return !!z?.betreiber;
}

// ---------------------------------------------------------------------------
// Übersicht und Speichern
// ---------------------------------------------------------------------------

export interface EinstellungsStand extends Einstellung {
  quelle: Quelle;
  /** Nur bei nicht geheimen Werten. Geheimes verlässt den Server nie. */
  wert: string | null;
  gesetzt: boolean;
  geaendert_von: string | null;
  geaendert_am: string | null;
}

export async function stand(): Promise<{ eintraege: EinstellungsStand[]; schluesselDa: boolean }> {
  merkeUrsprung();
  const zeilen = (
    await pool.query<Zeile>(
      `SELECT schluessel, wert, wert_geheim, geaendert_von, geaendert_am::text FROM systemeinstellung`,
    )
  ).rows;
  const eintraege = EINSTELLUNGEN.map((e) => {
    const z = zeilen.find((x) => x.schluessel === e.schluessel);
    const server = URSPRUNG.get(e.schluessel);
    const quelle: Quelle = z ? "verwaltung" : server ? "server" : e.vorgabe ? "vorgabe" : "leer";
    const geheim = e.art === "geheim";
    const wert = geheim ? null : (z?.wert ?? server ?? e.vorgabe ?? null);
    return {
      ...e,
      quelle,
      wert,
      gesetzt: quelle !== "leer",
      geaendert_von: z?.geaendert_von ?? null,
      geaendert_am: z?.geaendert_am ?? null,
    };
  });
  return { eintraege, schluesselDa: schluesselVorhanden() };
}

export type SpeicherErgebnis = { ok: true } | { ok: false; fehler: string };

/**
 * Setzt oder entfernt einen Wert. Wirkt sofort in diesem Prozess.
 */
export async function speichereEinstellung(
  schluessel: string,
  roh: string | null,
  wer: string,
): Promise<SpeicherErgebnis> {
  const e = NACH_SCHLUESSEL.get(schluessel);
  if (!e) return { ok: false, fehler: "Unbekannte Einstellung." };

  if (roh === null) {
    await pool.query(`DELETE FROM systemeinstellung WHERE schluessel = $1`, [schluessel]);
    await pool.query(
      `INSERT INTO systemeinstellung_protokoll (schluessel, aktion, wer) VALUES ($1, 'entfernt', $2)`,
      [schluessel, wer],
    );
    setzeUmfeld(schluessel, null);
    return { ok: true };
  }

  const p = pruefeWert(e, roh);
  if (!p.ok) return p;

  let klar: string | null = p.wert;
  let geheim: Buffer | null = null;
  if (e.art === "geheim") {
    if (!schluesselVorhanden()) {
      return {
        ok: false,
        fehler:
          "Auf dem Server fehlt der Hauptschlüssel (FINTS_SCHLUESSEL). Ohne ihn wird kein Passwort gespeichert.",
      };
    }
    geheim = verschluessele(p.wert);
    klar = null;
  }

  await pool.query(
    `INSERT INTO systemeinstellung (schluessel, wert, wert_geheim, geaendert_von)
     VALUES ($1, $2, $3, $4)
     ON CONFLICT (schluessel) DO UPDATE
        SET wert = $2, wert_geheim = $3, geaendert_von = $4, geaendert_am = now()`,
    [schluessel, klar, geheim, wer],
  );
  await pool.query(
    `INSERT INTO systemeinstellung_protokoll (schluessel, aktion, wer) VALUES ($1, 'gesetzt', $2)`,
    [schluessel, wer],
  );
  setzeUmfeld(schluessel, p.wert);
  return { ok: true };
}

export async function letzteAenderungen(): Promise<Array<{ schluessel: string; aktion: string; wer: string; wann: string }>> {
  return (
    await pool.query<{ schluessel: string; aktion: string; wer: string; wann: string }>(
      `SELECT schluessel, aktion, wer, wann::text FROM systemeinstellung_protokoll ORDER BY wann DESC LIMIT 20`,
    )
  ).rows;
}
