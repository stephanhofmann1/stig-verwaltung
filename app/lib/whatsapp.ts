/**
 * WhatsApp über die Cloud API von Meta (09.12.2026).
 *
 * WARUM
 *
 * Stephan am 09.12.2026: Die Verwaltung bekommt eine eigene WhatsApp-
 * Nummer, und alles läuft ins Portal. Bis dahin schrieben Mieter und
 * Interessenten an sein privates Telefon, und die Arbeit daran lag
 * außerhalb der Verwaltung -- für eine Übergabe unbrauchbar.
 *
 * WIE ES LÄUFT
 *
 *   Eingang   Meta ruft /api/whatsapp/webhook auf. Die Signatur
 *             (X-Hub-Signature-256, HMAC mit dem App-Geheimnis) wird
 *             geprüft, bevor irgendetwas gelesen wird. Jede Nachricht wird
 *             ein Eintrag im Vorgang des Absenders (verarbeiteWhatsapp):
 *             derselbe Vorgang für 14 Tage Gespräch, bei einem Mieter an
 *             seiner Wohnung, beim Kanalwechsel eines Interessenten
 *             ("Vorgang V-0042" aus dem wa.me-Link) in dessen Vorgang.
 *   Entwurf   Der Agent schreibt wie bei Mails, aber im Ton eines Chats und
 *             mit dem Verlauf (lib/agent.ts, kanal "whatsapp"), ohne Zitat
 *             und Signaturblock (lib/versand.ts, erstelleEntwurf) -- und
 *             gleich nach dem Eingang, nicht erst beim nächsten Lauf
 *             (lib/whatsapp-agent.ts).
 *   Versand   Erst nach Freigabe in der Akte, wie jede Mail
 *             (sendeWhatsappEntwurf). Nichts geht automatisch raus.
 *   Meldung   Meta meldet gesendet / zugestellt / gelesen / fehlgeschlagen.
 *             Bleibt die Meldung aus, kommt der Webhook nicht an -- das
 *             steht dann im Lagebericht.
 *
 * DIE 24-STUNDEN-REGEL
 *
 * Frei formulierte Nachrichten lässt Meta nur innerhalb von 24 Stunden
 * nach der letzten Nachricht des Gegenübers zu. Danach geht nur eine von
 * Meta genehmigte Vorlage. Der Versand prüft das vorher und sagt es in
 * einem Satz, statt die Fehlermeldung von Meta durchzureichen.
 *
 * Die reinen Teile (Signatur, Handschlag, Lesen der Nutzlast, Fenster,
 * Senden mit eingespritztem fetch) sind ohne Datenbank geprüft:
 * tests/whatsapp.test.ts.
 */

import { createHmac, timingSafeEqual } from "node:crypto";
import { one, query, tx } from "./db";
import { ordneEin } from "./einordnung";
import { anhaengeZu, endungFuerAblage, speichereAnhang } from "./anhaenge";

/** Die Version der Graph API, wenn in den Einstellungen nichts steht. */
export const VORGABE_VERSION = "v25.0";

/** Größte Datei, die aus WhatsApp übernommen wird. */
const MEDIEN_GRENZE = 25 * 1024 * 1024;

/** Größte Textlänge einer WhatsApp-Nachricht. */
const TEXT_GRENZE = 4096;

export type Holer = (url: string, init?: RequestInit) => Promise<Response>;

// ---------------------------------------------------------------------------
// Einstellungen
// ---------------------------------------------------------------------------

export interface WaKonfig {
  token: string;
  telefonId: string;
  version: string;
}

/** Was zum Senden gebraucht wird; null, wenn etwas fehlt. */
export function konfig(env: Record<string, string | undefined> = process.env): WaKonfig | null {
  const token = (env.WHATSAPP_TOKEN ?? "").trim();
  const telefonId = (env.WHATSAPP_TELEFON_ID ?? "").trim();
  if (!token || !telefonId) return null;
  const version = (env.WHATSAPP_API_VERSION ?? "").trim() || VORGABE_VERSION;
  return { token, telefonId, version };
}

export function eingerichtet(env: Record<string, string | undefined> = process.env): boolean {
  return konfig(env) !== null;
}

export const NICHT_EINGERICHTET =
  "WhatsApp ist noch nicht eingerichtet. Unter Einstellungen › WhatsApp " +
  "fehlen Zugangsschlüssel oder Telefonnummer-ID.";

export const FENSTER_ZU =
  "Das 24-Stunden-Fenster ist zu: Frei formulierte WhatsApp-Nachrichten " +
  "erlaubt Meta nur bis 24 Stunden nach der letzten Nachricht des " +
  "Gegenübers. Bitte per Mail oder Brief antworten oder warten, bis er " +
  "wieder schreibt.";

// ---------------------------------------------------------------------------
// Webhook: Handschlag und Signatur
// ---------------------------------------------------------------------------

/** Vergleich in fester Zeit -- ein Prüfwort soll sich nicht erraten lassen. */
function gleich(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * Der Handschlag, mit dem Meta die Webhook-Adresse bestätigt: GET mit
 * hub.mode=subscribe, hub.verify_token und hub.challenge. Stimmt das
 * Prüfwort, geht die challenge unverändert zurück. Sonst null.
 */
export function handschlag(p: URLSearchParams, pruefwort: string | undefined): string | null {
  const soll = (pruefwort ?? "").trim();
  if (!soll) return null;
  if (p.get("hub.mode") !== "subscribe") return null;
  if (!gleich(p.get("hub.verify_token") ?? "", soll)) return null;
  return p.get("hub.challenge");
}

/**
 * Stammt die Nachricht von Meta? Meta signiert den Rohtext mit dem
 * App-Geheimnis (HMAC-SHA256) und schickt "sha256=<hex>" im Kopf
 * X-Hub-Signature-256. Ohne Geheimnis wird nichts angenommen.
 */
export function signaturGueltig(
  roh: string | Buffer,
  kopf: string | null | undefined,
  geheimnis: string | undefined,
): boolean {
  const g = (geheimnis ?? "").trim();
  if (!g || !kopf || !kopf.startsWith("sha256=")) return false;
  const erwartet = createHmac("sha256", g).update(roh).digest("hex");
  return gleich(kopf.slice("sha256=".length).toLowerCase(), erwartet);
}

// ---------------------------------------------------------------------------
// Nutzlast lesen
// ---------------------------------------------------------------------------

export interface WaMedium {
  id: string;
  mime: string | null;
  dateiname: string | null;
}

export interface WaEingang {
  /** Die Telefonnummer-ID der Verwaltung, an die geschrieben wurde. */
  telefonId: string;
  /** Absender, wie Meta ihn liefert (wa_id, nur Ziffern). */
  von: string;
  /** Profilname des Absenders, falls mitgeschickt. */
  name: string | null;
  /** Kennung der Nachricht bei Meta (wamid…). */
  id: string;
  /** Zeitpunkt als ISO-Text. */
  zeit: string;
  typ: string;
  /** Was im Vorgang als Text steht. */
  text: string;
  medium: WaMedium | null;
}

export interface WaStatus {
  id: string;
  status: string;
  zeit: string;
  fehler: string | null;
}

type Roh = Record<string, unknown>;
const obj = (w: unknown): Roh => (w && typeof w === "object" ? (w as Roh) : {});
const arr = (w: unknown): unknown[] => (Array.isArray(w) ? w : []);
const str = (w: unknown): string => (typeof w === "string" ? w : typeof w === "number" ? String(w) : "");

function zeitAus(ts: unknown): string {
  const s = Number(str(ts));
  return Number.isFinite(s) && s > 0 ? new Date(s * 1000).toISOString() : new Date().toISOString();
}

const MEDIENTYPEN = ["image", "video", "audio", "document", "sticker"] as const;
const MEDIENNAME: Record<string, string> = {
  image: "Foto",
  video: "Video",
  audio: "Sprachnachricht",
  document: "Dokument",
  sticker: "Sticker",
};

/**
 * Macht aus einer Nachricht von Meta den Text, der im Vorgang steht.
 * null heißt: keine Nachricht, die einen Vorgang braucht (Reaktionen).
 */
export function textFuer(m: Roh): { text: string; medium: WaMedium | null } | null {
  const typ = str(m.type);
  if (typ === "reaction") return null;
  if (typ === "text") return { text: str(obj(m.text).body), medium: null };
  if ((MEDIENTYPEN as readonly string[]).includes(typ)) {
    const d = obj(m[typ]);
    const titel = str(d.caption) || str(d.filename);
    return {
      text: `[${MEDIENNAME[typ]}]${titel ? ` ${titel}` : ""}`,
      medium: str(d.id)
        ? { id: str(d.id), mime: str(d.mime_type) || null, dateiname: str(d.filename) || null }
        : null,
    };
  }
  if (typ === "location") {
    const l = obj(m.location);
    const ort = [str(l.name), str(l.address)].filter(Boolean).join(", ");
    return {
      text: `[Standort] ${ort || `${str(l.latitude)}, ${str(l.longitude)}`}`.trim(),
      medium: null,
    };
  }
  if (typ === "button") return { text: str(obj(m.button).text), medium: null };
  if (typ === "interactive") {
    const i = obj(m.interactive);
    const wahl = obj(i.button_reply).title ?? obj(i.list_reply).title;
    return { text: str(wahl) || "[Auswahl]", medium: null };
  }
  if (typ === "contacts") return { text: "[Kontakt geteilt]", medium: null };
  return { text: `[Nachricht vom Typ „${typ || "unbekannt"}“ – bitte in WhatsApp ansehen]`, medium: null };
}

/**
 * Liest, was Meta an den Webhook schickt: eingegangene Nachrichten und
 * Meldungen zu gesendeten. Alles, was nicht passt, fällt still weg --
 * die Nutzlast kommt von außen und wird wie Fremdtext behandelt.
 */
export function leseNutzlast(n: unknown): { eingaenge: WaEingang[]; meldungen: WaStatus[] } {
  const eingaenge: WaEingang[] = [];
  const meldungen: WaStatus[] = [];
  for (const e of arr(obj(n).entry)) {
    for (const ch of arr(obj(e).changes)) {
      const c = obj(ch);
      if (str(c.field) !== "messages") continue;
      const v = obj(c.value);
      const telefonId = str(obj(v.metadata).phone_number_id);
      const namen = new Map<string, string>();
      for (const k of arr(v.contacts)) {
        const kk = obj(k);
        const name = str(obj(kk.profile).name).trim();
        if (str(kk.wa_id) && name) namen.set(str(kk.wa_id), name);
      }
      for (const mm of arr(v.messages)) {
        const m = obj(mm);
        const von = str(m.from);
        const id = str(m.id);
        if (!von || !id) continue;
        const inhalt = textFuer(m);
        if (!inhalt) continue;
        eingaenge.push({
          telefonId,
          von,
          name: namen.get(von) ?? null,
          id,
          zeit: zeitAus(m.timestamp),
          typ: str(m.type),
          text: inhalt.text,
          medium: inhalt.medium,
        });
      }
      for (const ss of arr(v.statuses)) {
        const s = obj(ss);
        if (!str(s.id) || !str(s.status)) continue;
        const f = obj(arr(s.errors)[0]);
        const fehler = [str(f.title), str(obj(f.error_data).details)].filter(Boolean).join(": ");
        meldungen.push({ id: str(s.id), status: str(s.status), zeit: zeitAus(s.timestamp), fehler: fehler || null });
      }
    }
  }
  return { eingaenge, meldungen };
}

/** "4915112345678" -> "+4915112345678" */
export function e164(waId: string): string {
  const d = String(waId ?? "").replace(/\D/g, "");
  return d ? `+${d}` : "";
}

/** Ist das 24-Stunden-Fenster für frei formulierte Nachrichten offen? */
export function fensterOffen(letzterEingang: Date | null, jetzt: Date = new Date()): boolean {
  if (!letzterEingang || Number.isNaN(letzterEingang.getTime())) return false;
  return jetzt.getTime() - letzterEingang.getTime() < 24 * 60 * 60 * 1000;
}

/** Was Meta meldet, in den Worten der Verwaltung. */
export function zustellungAus(status: string): "gesendet" | "zugestellt" | "gelesen" | "fehlgeschlagen" | null {
  switch (status) {
    case "sent":
      return "gesendet";
    case "delivered":
      return "zugestellt";
    case "read":
      return "gelesen";
    case "failed":
      return "fehlgeschlagen";
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Senden (ohne Datenbank, fetch eingespritzt)
// ---------------------------------------------------------------------------

export type SendeErgebnis = { ok: true; id: string } | { ok: false; fehler: string };

/** Schickt einen Text an eine Nummer. Prüft nichts außer der Antwort von Meta. */
export async function sendeText(
  an: string,
  text: string,
  k: WaKonfig,
  holen: Holer = fetch as unknown as Holer,
): Promise<SendeErgebnis> {
  const ziel = String(an ?? "").replace(/\D/g, "");
  if (!ziel) return { ok: false, fehler: "Keine gültige Telefonnummer." };
  const inhalt = String(text ?? "").trim();
  if (!inhalt) return { ok: false, fehler: "Die Nachricht ist leer." };
  if (inhalt.length > TEXT_GRENZE) {
    return { ok: false, fehler: `Zu lang für WhatsApp (${inhalt.length} von höchstens ${TEXT_GRENZE} Zeichen).` };
  }
  try {
    const res = await holen(
      `https://graph.facebook.com/${k.version}/${encodeURIComponent(k.telefonId)}/messages`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${k.token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: ziel,
          type: "text",
          text: { preview_url: false, body: inhalt },
        }),
      },
    );
    const d = obj(await res.json().catch(() => ({})));
    if (!res.ok) {
      const f = obj(d.error);
      return { ok: false, fehler: `WhatsApp ${res.status}: ${str(f.message) || "unbekannter Fehler"}` };
    }
    const id = str(obj(arr(d.messages)[0]).id);
    return id ? { ok: true, id } : { ok: false, fehler: "WhatsApp hat keine Nachrichtenkennung zurückgegeben." };
  } catch (e) {
    return { ok: false, fehler: `WhatsApp nicht erreichbar: ${(e as Error).message}` };
  }
}

// ---------------------------------------------------------------------------
// Eingang verarbeiten (Datenbank, unter dem Mandanten des Aufrufers)
// ---------------------------------------------------------------------------

/** So lange gilt ein WhatsApp-Vorgang als dasselbe Gespräch. */
const GESPRAECH_TAGE = 14;

/**
 * Die Vorgangsnummer aus dem vorbefüllten Text des wa.me-Links
 * (lib/nachfassen.ts, waLink): "… Westanlage 9. Vorgang V-0042".
 */
export function vorgangsReferenz(text: string): string | null {
  const m = /\bVorgang\s+(V-\d{4,})\b/i.exec(String(text ?? ""));
  return m ? m[1].toUpperCase() : null;
}

export interface WaVerarbeitung {
  vorgang_id: string;
  nachricht_id: string;
  neu: boolean;
  doppelt: boolean;
}

export async function verarbeiteWhatsapp(e: WaEingang): Promise<WaVerarbeitung> {
  const telefon = e164(e.von);
  const name = (e.name ?? "").trim() || telefon;
  const einordnung = await ordneEin("WhatsApp", e.text, "");

  return tx(async (c) => {
    // Nachrichten derselben Nummer nacheinander: Meta stellt auch parallel
    // zu, und zwei gleichzeitige erste Nachrichten legten sonst zwei
    // Kontakte und zwei Vorgänge an. Die Sperre endet mit der Buchung.
    await c.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [`whatsapp:${telefon}`]);

    const doppelt = await c.query<{ id: string; vorgang_id: string }>(
      `SELECT id, vorgang_id FROM nachricht WHERE kanal = 'whatsapp' AND extern_id = $1`,
      [e.id],
    );
    if (doppelt.rows[0]) {
      return { vorgang_id: doppelt.rows[0].vorgang_id, nachricht_id: doppelt.rows[0].id, neu: false, doppelt: true };
    }

    // Kanalwechsel (db/005): Ein Interessent, dem die Verwaltung den
    // wa.me-Link geschickt hat, schreibt mit dem vorbefüllten Text
    // "… Vorgang V-0042". Dann gehört die Nachricht in DIESEN Vorgang; der
    // Trigger aus db/005 setzt den Wechsel beim Einfügen auf "erfolgt" und
    // beendet das Nachfassen per Mail. Nur Vorgänge, die genau darauf
    // warten -- sonst könnte jeder mit einer erfundenen Nummer in eine
    // fremde Akte schreiben und bekäme deren Verlauf in den Entwurf.
    const ref = vorgangsReferenz(e.text);
    const wechsel = ref
      ? ((
          await c.query<{ id: string; kontakt_id: string | null }>(
            `SELECT id, kontakt_id FROM vorgang WHERE referenz = $1 AND kanalwechsel = 'offen' LIMIT 1`,
            [ref],
          )
        ).rows[0] ?? null)
      : null;

    // Kontakt über die Nummer, sonst der des Vorgangs beim Kanalwechsel,
    // sonst neu. Eine Einwilligung wird dabei NICHT vermerkt: Wer schreibt,
    // bekommt eine Antwort -- für Nachrichten, die wir von uns aus
    // schicken, braucht es mehr.
    let kontaktId =
      (
        await c.query<{ kontakt_id: string }>(
          `SELECT kontakt_id FROM kontakt_telefon WHERE nummer_e164 = $1 LIMIT 1`,
          [telefon],
        )
      ).rows[0]?.kontakt_id ?? null;
    if (!kontaktId && wechsel?.kontakt_id) {
      kontaktId = wechsel.kontakt_id;
      await c.query(
        `INSERT INTO kontakt_telefon (kontakt_id, nummer_e164) VALUES ($1, $2)
         ON CONFLICT DO NOTHING`,
        [kontaktId, telefon],
      );
    }
    if (!kontaktId) {
      const k = await c.query<{ id: string }>(
        `INSERT INTO kontakt (anzeigename, rolle) VALUES ($1, $2) RETURNING id`,
        [name, einordnung.kategorie === "interessent" ? "interessent" : "sonstige"],
      );
      kontaktId = k.rows[0].id;
      await c.query(
        `INSERT INTO kontakt_telefon (kontakt_id, nummer_e164) VALUES ($1, $2)
         ON CONFLICT DO NOTHING`,
        [kontaktId, telefon],
      );
    }

    // Wohnt der Absender bei uns, gehört der Vorgang zu seiner Wohnung.
    const wohnung = (
      await c.query<{ objekt_id: string; einheit_id: string }>(
        `SELECT e.objekt_id, m.einheit_id
           FROM mietverhaeltnis m JOIN einheit e ON e.id = m.einheit_id
          WHERE m.kontakt_id = $1 AND m.beginn <= current_date
            AND (m.ende IS NULL OR m.ende >= current_date)
          ORDER BY m.beginn DESC LIMIT 1`,
        [kontaktId],
      )
    ).rows[0];
    const kategorie =
      wohnung && (einordnung.kategorie === "sonstige" || einordnung.kategorie === "interessent")
        ? "mieter"
        : einordnung.kategorie;

    // Dasselbe Gespräch: offener Vorgang dieses Kontakts mit WhatsApp in
    // den letzten GESPRAECH_TAGE Tagen. Sonst ein neuer Vorgang.
    const laufend = wechsel ?? (
      await c.query<{ id: string }>(
        `SELECT v.id FROM vorgang v
          WHERE v.kontakt_id = $1 AND v.status <> 'erledigt'
            AND EXISTS (SELECT 1 FROM nachricht n
                         WHERE n.vorgang_id = v.id AND n.kanal = 'whatsapp'
                           AND coalesce(n.empfangen_am, n.gesendet_am, n.angelegt_am)
                               > now() - make_interval(days => $2))
          ORDER BY v.geaendert_am DESC LIMIT 1`,
        [kontaktId, GESPRAECH_TAGE],
      )
    ).rows[0];

    let vorgangId: string;
    let neu = false;
    if (laufend) {
      vorgangId = laufend.id;
      // Wieder offen, wenn er wartete (oder beim Kanalwechsel schon zu
      // war). Die Kategorie wird nachgeschärft, solange sie "sonstige" ist:
      // Im Chat ist die erste Nachricht oft nur "Hallo", worum es geht,
      // steht in der zweiten.
      await c.query(
        `UPDATE vorgang
            SET status = CASE WHEN status = 'wartet' OR $3 THEN 'offen' ELSE status END,
                heikel = heikel OR $2,
                kategorie = CASE WHEN kategorie = 'sonstige' AND $4::text <> 'sonstige'
                                 THEN $4::text ELSE kategorie END,
                einordnung_quelle = CASE WHEN kategorie = 'sonstige' AND $4::text <> 'sonstige'
                                         THEN $5 ELSE einordnung_quelle END,
                einordnung_stichwort = CASE WHEN kategorie = 'sonstige' AND $4::text <> 'sonstige'
                                            THEN $6 ELSE einordnung_stichwort END,
                einordnung_fundstelle = CASE WHEN kategorie = 'sonstige' AND $4::text <> 'sonstige'
                                             THEN $7 ELSE einordnung_fundstelle END,
                geaendert_am = now()
          WHERE id = $1`,
        [
          vorgangId,
          einordnung.heikel,
          wechsel !== null,
          kategorie,
          einordnung.quelle,
          einordnung.stichwort,
          einordnung.fundstelle,
        ],
      );
    } else {
      const v = await c.query<{ id: string }>(
        `INSERT INTO vorgang (betreff, kategorie, heikel, kontakt_id, herkunft,
                              objekt_id, einheit_id,
                              einordnung_quelle, einordnung_stichwort,
                              einordnung_fundstelle, einordnung_am)
         VALUES ($1, $2, $3, $4, 'whatsapp', $5, $6, $7, $8, $9, now())
         RETURNING id`,
        [
          `WhatsApp von ${name}`,
          kategorie,
          einordnung.heikel,
          kontaktId,
          wohnung?.objekt_id ?? null,
          wohnung?.einheit_id ?? null,
          einordnung.quelle,
          einordnung.stichwort,
          einordnung.fundstelle,
        ],
      );
      vorgangId = v.rows[0].id;
      neu = true;
    }

    const n = await c.query<{ id: string }>(
      `INSERT INTO nachricht
         (vorgang_id, richtung, status, kanal, extern_id, von_email, von_name,
          von_telefon, betreff, koerper_text, empfangen_am)
       VALUES ($1, 'ein', 'empfangen', 'whatsapp', $2, $3, $4, $3, $5, $6, $7::timestamptz)
       RETURNING id`,
      [vorgangId, e.id, telefon, e.name, "WhatsApp", e.text, e.zeit],
    );
    await c.query(
      `INSERT INTO protokoll (vorgang_id, nachricht_id, ereignis, details)
       VALUES ($1, $2, 'whatsapp_empfangen', $3::jsonb)`,
      [
        vorgangId,
        n.rows[0].id,
        JSON.stringify({
          typ: e.typ,
          kategorie,
          heikel: einordnung.heikel,
          vorgang_neu: neu,
          ...(wechsel ? { kanalwechsel: ref } : {}),
        }),
      ],
    );
    return { vorgang_id: vorgangId, nachricht_id: n.rows[0].id, neu, doppelt: false };
  });
}

/** Endung für eine Datei aus WhatsApp, nach dem MIME-Typ. */
export function endungFuerMime(mime: string | null): string {
  const m = (mime ?? "").split(";")[0].trim().toLowerCase();
  const tabelle: Record<string, string> = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "audio/ogg": ".ogg",
    "audio/mpeg": ".mp3",
    "audio/mp4": ".m4a",
    "audio/aac": ".aac",
    "video/mp4": ".mp4",
    "video/3gpp": ".3gp",
    "application/pdf": ".pdf",
  };
  return tabelle[m] ?? ".bin";
}

/**
 * Holt ein Foto, Dokument oder eine Sprachnachricht von Meta und legt es
 * als Anhang an die Nachricht. Scheitert das, bleibt die Nachricht stehen
 * -- mit dem Hinweis im Text, dass es ein Foto gab.
 */
export async function holeMedium(
  nachrichtId: string,
  m: WaMedium,
  k: WaKonfig,
  holen: Holer = fetch as unknown as Holer,
): Promise<boolean> {
  const kopf = { Authorization: `Bearer ${k.token}` };
  const info = await holen(`https://graph.facebook.com/${k.version}/${encodeURIComponent(m.id)}`, { headers: kopf });
  if (!info.ok) throw new Error(`Medium ${m.id}: Status ${info.status}`);
  const d = obj(await info.json());
  const url = str(d.url);
  if (!url.startsWith("https://")) throw new Error(`Medium ${m.id}: keine Adresse`);
  if (Number(d.file_size) > MEDIEN_GRENZE) throw new Error(`Medium ${m.id}: zu groß`);
  const datei = await holen(url, { headers: kopf });
  if (!datei.ok) throw new Error(`Medium ${m.id}: Laden mit Status ${datei.status}`);
  const inhalt = new Uint8Array(await datei.arrayBuffer());
  if (inhalt.byteLength > MEDIEN_GRENZE) throw new Error(`Medium ${m.id}: zu groß`);
  const mime = m.mime ?? (str(d.mime_type) || null);
  const endung = m.dateiname ? endungFuerAblage(null, m.dateiname) : endungFuerMime(mime);
  const dateiname = m.dateiname ?? `whatsapp-${m.id.slice(-8)}${endung}`;
  const r = await speichereAnhang({ nachrichtId, dateiname, inhalt, mime, endung, richtung: "eingehend" });
  return r !== null;
}

/** Trägt eine Meldung von Meta an der gesendeten Nachricht ein. */
export async function setzeZustellung(s: WaStatus): Promise<boolean> {
  const neu = zustellungAus(s.status);
  if (!neu) return false;
  // Meldungen kommen nicht immer in der richtigen Reihenfolge ("gelesen"
  // vor "zugestellt"). Eine spätere Stufe wird nie zurückgesetzt.
  const r = await query<{ id: string }>(
    `UPDATE nachricht
        SET zustellung = $2, zustellung_am = $3::timestamptz, zustellung_fehler = $4
      WHERE kanal = 'whatsapp' AND extern_id = $1
        AND (CASE coalesce(zustellung, '') WHEN 'fehlgeschlagen' THEN 4 WHEN 'gelesen' THEN 3
                  WHEN 'zugestellt' THEN 2 WHEN 'gesendet' THEN 1 ELSE 0 END)
            < (CASE $2 WHEN 'fehlgeschlagen' THEN 4 WHEN 'gelesen' THEN 3
                       WHEN 'zugestellt' THEN 2 WHEN 'gesendet' THEN 1 ELSE 0 END)
      RETURNING id`,
    [s.id, neu, s.zeit, s.fehler],
  );
  return r.length > 0;
}

// ---------------------------------------------------------------------------
// Versand eines freigegebenen Entwurfs
// ---------------------------------------------------------------------------

/**
 * Sendet einen WhatsApp-Entwurf. Aufgerufen von sendeEntwurf()
 * (lib/versand.ts), also erst nach dem Klick in der Akte.
 */
export async function sendeWhatsappEntwurf(
  n: { id: string; vorgang_id: string; koerper_text: string; an_telefon?: string | null },
  opts: { holen?: Holer; jetzt?: Date } = {},
): Promise<{ ok: boolean; fehler?: string; message_id?: string }> {
  const k = konfig();
  if (!k) return { ok: false, fehler: NICHT_EINGERICHTET };
  const an = (n.an_telefon ?? "").trim();
  if (!an) return { ok: false, fehler: "Am Entwurf steht keine WhatsApp-Nummer." };
  if ((await anhaengeZu(n.id)).length > 0) {
    return {
      ok: false,
      fehler: "Anhänge gehen per WhatsApp noch nicht. Bitte ohne Anhang senden oder per Mail.",
    };
  }

  const letzter = await one<{ zeit: string | null }>(
    `SELECT max(empfangen_am)::text AS zeit FROM nachricht
      WHERE vorgang_id = $1 AND richtung = 'ein' AND kanal = 'whatsapp' AND von_telefon = $2`,
    [n.vorgang_id, an],
  );
  if (!fensterOffen(letzter?.zeit ? new Date(letzter.zeit) : null, opts.jetzt)) {
    return { ok: false, fehler: FENSTER_ZU };
  }

  const r = await sendeText(an, n.koerper_text, k, opts.holen);
  if (!r.ok) return { ok: false, fehler: r.fehler };

  await tx(async (c) => {
    await c.query(
      `UPDATE nachricht SET status = 'gesendet', gesendet_am = now(), extern_id = $2 WHERE id = $1`,
      [n.id, r.id],
    );
    await c.query(`UPDATE vorgang SET status = 'wartet' WHERE id = $1 AND status = 'offen'`, [n.vorgang_id]);
    await c.query(
      `INSERT INTO protokoll (vorgang_id, nachricht_id, ereignis, details)
       VALUES ($1, $2, 'freigegeben_und_gesendet', $3::jsonb)`,
      [n.vorgang_id, n.id, JSON.stringify({ versandweg: "whatsapp", an })],
    );
  });
  return { ok: true, message_id: r.id };
}
