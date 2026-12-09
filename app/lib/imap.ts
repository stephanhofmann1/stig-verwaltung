import { ImapFlow } from "imapflow";
import { simpleParser } from "mailparser";
import { one, query } from "./db";
import { verarbeiteEingang, type EingehendeMail } from "./eingang";
import { sichereAnhang, type BelegErgebnis } from "./belege";

/**
 * Holt neue Nachrichten aus dem Postfach.
 *
 * Statt auf einen Webhook zu warten, fragt die Plattform selbst an. Das
 * funktioniert mit jedem Postfach, auch mit GMX, und braucht weder eigene
 * Domain noch Cloudflare. Der Nachteil ist die Zustellbarkeit beim
 * Versand — darum ist das der Start, nicht das Ziel.
 *
 * Fortschritt wird über die IMAP-UID gemerkt. Das ist zuverlässiger als
 * das Gelesen-Kennzeichen, denn wer die Mail nebenbei im Mailprogramm
 * öffnet, soll den Abruf nicht durcheinanderbringen.
 */

export interface AbrufErgebnis {
  geholt: number;
  verarbeitet: number;
  belege: number;
  fehler: string[];
  letzte_uid: number;
  neu_begonnen?: boolean;
  /** Erster Abruf dieses Postfachs: begonnen beim aktuellen Stand (siehe startpunkt). */
  erstabruf?: boolean;
}

/**
 * Sind IMAP-Zugangsdaten hinterlegt?
 *
 * Getrennt von zugang(), weil "nicht eingerichtet" und "eingerichtet,
 * aber kaputt" zwei verschiedene Lagen sind. Der nächtliche Lauf muss
 * das unterscheiden können, ohne eine Fehlermeldung nach ihrem Wortlaut
 * zu durchsuchen -- ein Kennzeichen, das an einem Meldungstext hängt,
 * wird beim ersten Umformulieren still falsch.
 */
export function imapEingerichtet(): boolean {
  return Boolean(
    process.env.IMAP_HOST &&
      process.env.IMAP_BENUTZER &&
      process.env.IMAP_PASSWORT,
  );
}

function zugang() {
  const host = process.env.IMAP_HOST;
  const benutzer = process.env.IMAP_BENUTZER;
  const passwort = process.env.IMAP_PASSWORT;
  if (!host || !benutzer || !passwort) {
    throw new Error(
      "IMAP_HOST, IMAP_BENUTZER und IMAP_PASSWORT müssen gesetzt sein.",
    );
  }
  return {
    host,
    port: Number(process.env.IMAP_PORT ?? 993),
    secure: (process.env.IMAP_TLS ?? "ja") !== "nein",
    auth: { user: benutzer, pass: passwort },
    logger: false as const,
  };
}

/** Wie viele Nachrichten höchstens pro Lauf — schützt vor dem ersten Lauf. */
const HOECHSTENS = Number(process.env.IMAP_STAPEL ?? 50);

/**
 * Ab welcher UID gelesen wird.
 *
 * DER ERSTE ABRUF (09.12.2026)
 *
 * Bis heute begann ein frisch eingerichtetes Postfach bei UID 0. Für das
 * GMX-Postfach der eGbR hiesse das: Jede Mail der letzten Jahre wird ein
 * Vorgang, fünfzig je Lauf, zweimal täglich, und der Agent schreibt zu
 * jeder alten Mieteranfrage einen Antwortentwurf. Das Postfach soll ins
 * Portal, nicht seine Vergangenheit.
 *
 * Darum beginnt der erste Abruf beim aktuellen Stand -- es kommen nur
 * Mails, die ab jetzt eingehen. Soll er ein Stück zurückgreifen (etwa die
 * letzten sieben Tage, damit Unbeantwortetes nicht durchrutscht), steht
 * die Zahl der Tage in IMAP_ERSTABRUF_TAGE; dann beginnt er bei der
 * ältesten Mail dieses Zeitraums (`frueheste`).
 *
 * Erkannt wird der erste Abruf daran, dass noch nie eine Gültigkeit
 * (uidvalidity) gespeichert wurde und keine UID gemerkt ist.
 *
 * Wechselt der Anbieter die Gültigkeit, sind alle gemerkten UIDs wertlos;
 * dann wird ebenfalls vom aktuellen Stand neu begonnen.
 */
export function startpunkt(
  fach: { letzte_uid: number; uidvalidity: number | null },
  mb: { uidValidity: number; uidNext: number },
  frueheste: number | null = null,
): { ab: number; anlass: "fortsetzen" | "erstabruf" | "gueltigkeit" } {
  const ende = Math.max(0, mb.uidNext - 1);
  if (fach.uidvalidity !== null && fach.uidvalidity !== mb.uidValidity) {
    return { ab: ende, anlass: "gueltigkeit" };
  }
  if (fach.uidvalidity === null && fach.letzte_uid === 0) {
    const ab = frueheste !== null && frueheste > 0 ? Math.min(frueheste - 1, ende) : ende;
    return { ab, anlass: "erstabruf" };
  }
  return { ab: fach.letzte_uid, anlass: "fortsetzen" };
}

/** Tage, die der erste Abruf zurückgreift (IMAP_ERSTABRUF_TAGE). 0 = nur Neues. */
export function erstabrufTage(roh: string | undefined = process.env.IMAP_ERSTABRUF_TAGE): number {
  const n = Number((roh ?? "").trim() || 0);
  return Number.isInteger(n) && n > 0 ? Math.min(n, 60) : 0;
}

export async function ruefeAb(): Promise<AbrufErgebnis> {
  const fach = await one<{
    id: string;
    ordner: string;
    letzte_uid: string;
    uidvalidity: string | null;
  }>(
    `SELECT id, ordner, letzte_uid::text, uidvalidity::text
       FROM postfach WHERE bezeichnung = 'standard' AND aktiv`,
  );
  if (!fach) throw new Error("Kein aktives Postfach eingerichtet.");

  const ergebnis: AbrufErgebnis = {
    geholt: 0,
    verarbeitet: 0,
    belege: 0,
    fehler: [],
    letzte_uid: Number(fach.letzte_uid),
  };

  const client = new ImapFlow(zugang());
  await client.connect();

  try {
    const schloss = await client.getMailboxLock(fach.ordner);
    try {
      const mb = client.mailbox;
      if (!mb || typeof mb === "boolean") {
        throw new Error(`Ordner ${fach.ordner} nicht erreichbar.`);
      }

      const gueltigkeit = Number(mb.uidValidity);
      const gemerkt = {
        letzte_uid: Number(fach.letzte_uid),
        uidvalidity: fach.uidvalidity === null ? null : Number(fach.uidvalidity),
      };
      const kasten = { uidValidity: gueltigkeit, uidNext: Number(mb.uidNext) };

      // Beim ersten Abruf mit Rückgriff: die älteste Mail im Zeitraum suchen.
      let frueheste: number | null = null;
      const tage = erstabrufTage();
      if (gemerkt.uidvalidity === null && gemerkt.letzte_uid === 0 && tage > 0) {
        const seit = new Date(Date.now() - tage * 24 * 60 * 60 * 1000);
        const uids = await client.search({ since: seit }, { uid: true });
        if (Array.isArray(uids) && uids.length > 0) frueheste = Math.min(...uids);
      }

      const start = startpunkt(gemerkt, kasten, frueheste);
      let ab = start.ab;
      if (start.anlass === "gueltigkeit") ergebnis.neu_begonnen = true;
      if (start.anlass === "erstabruf") {
        ergebnis.erstabruf = true;
        // Den Startpunkt sofort merken. Kommt im Zeitraum nichts, bliebe
        // sonst alles beim Alten -- und der nächste Lauf hielte sich
        // wieder für den ersten.
        await query(
          `UPDATE postfach SET letzte_uid = $2, uidvalidity = $3 WHERE id = $1`,
          [fach.id, ab, gueltigkeit],
        );
      }

      const bereich = `${ab + 1}:*`;
      const nachrichten: Array<{ uid: number; roh: Buffer }> = [];

      for await (const m of client.fetch(
        bereich,
        { uid: true, source: true },
        { uid: true },
      )) {
        // Der Bereich "n:*" liefert immer mindestens eine Nachricht,
        // auch wenn nichts Neues da ist — darum zusätzlich prüfen.
        if (m.uid <= ab) continue;
        nachrichten.push({ uid: m.uid, roh: m.source as Buffer });
        if (nachrichten.length >= HOECHSTENS) break;
      }

      nachrichten.sort((a, b) => a.uid - b.uid);
      ergebnis.geholt = nachrichten.length;

      for (const n of nachrichten) {
        try {
          const p = await simpleParser(n.roh);
          const an = Array.isArray(p.to) ? p.to : p.to ? [p.to] : [];
          const cc = Array.isArray(p.cc) ? p.cc : p.cc ? [p.cc] : [];

          const mail: EingehendeMail = {
            von_email:
              p.from?.value?.[0]?.address ?? "unbekannt@example.invalid",
            von_name: p.from?.value?.[0]?.name ?? null,
            an_emails: an.flatMap((a) =>
              a.value.map((v) => v.address ?? "").filter(Boolean),
            ),
            cc_emails: cc.flatMap((a) =>
              a.value.map((v) => v.address ?? "").filter(Boolean),
            ),
            betreff: p.subject ?? "",
            koerper_text: p.text ?? "",
            message_id: p.messageId ?? null,
            in_reply_to: p.inReplyTo ?? null,
            referenzen: p.references ?? null,
            empfangen_am: p.date?.toISOString() ?? null,
          };

          const r = await verarbeiteEingang(mail);
          ergebnis.verarbeitet++;

          if (r.begruendung !== "Bereits eingeliefert (gleiche Message-ID).") {
            const kontakt = await one<{ kontakt_id: string }>(
              `SELECT kontakt_id FROM kontakt_email WHERE lower(email) = lower($1)`,
              [mail.von_email],
            );
            for (const a of p.attachments ?? []) {
              if (!a.filename) continue;
              const b: BelegErgebnis = await sichereAnhang(
                {
                  dateiname: a.filename,
                  mime_typ: a.contentType ?? null,
                  inhalt_base64: Buffer.from(a.content).toString("base64"),
                },
                {
                  vorgang_id: r.vorgang_id,
                  nachricht_id: r.nachricht_id,
                  kontakt_id: kontakt?.kontakt_id ?? null,
                  betreff: mail.betreff ?? "",
                  koerper: mail.koerper_text ?? "",
                },
              );
              if (b.beleg_id) ergebnis.belege++;
            }
          }

          // Stand nach JEDER Nachricht fortschreiben. Bricht der Lauf ab,
          // geht höchstens die eine verloren, die gerade dran war.
          ergebnis.letzte_uid = n.uid;
          await query(
            `UPDATE postfach SET letzte_uid = $2, uidvalidity = $3 WHERE id = $1`,
            [fach.id, n.uid, gueltigkeit],
          );
        } catch (e) {
          ergebnis.fehler.push(`UID ${n.uid}: ${(e as Error).message}`);
          // Trotz Fehler weiterzählen, sonst hängt der Abruf für immer an
          // einer einzigen kaputten Nachricht fest.
          ergebnis.letzte_uid = n.uid;
          await query(
            `UPDATE postfach SET letzte_uid = $2, uidvalidity = $3 WHERE id = $1`,
            [fach.id, n.uid, gueltigkeit],
          );
        }
      }

      await query(
        `UPDATE postfach
            SET letzter_lauf = now(), uidvalidity = $2,
                letzter_fehler = $3
          WHERE id = $1`,
        [
          fach.id,
          gueltigkeit,
          ergebnis.fehler.length ? ergebnis.fehler.join(" | ").slice(0, 500) : null,
        ],
      );
    } finally {
      schloss.release();
    }
  } finally {
    await client.logout().catch(() => client.close());
  }

  return ergebnis;
}
