import { createHash } from "node:crypto";
import { request } from "node:https";

/**
 * Die Schnittstelle zu LetterXpress (LXP API v3).
 *
 * Dokumentation: https://www.letterxpress.de/storage/files/lxp-api_dokumentation.pdf
 *
 * Diese Datei weiß nichts von der Datenbank. Oben stehen reine Funktionen
 * (Auftrag bauen, Antwort deuten), unten der Transport. So lässt sich
 * prüfen, was an LetterXpress geht und wie eine Antwort gelesen wird, ohne
 * dass ein Brief gedruckt wird -- siehe tests/letterxpress.test.ts.
 *
 * ZWEI EIGENHEITEN DER SCHNITTSTELLE
 *
 * 1. Die Anmeldung steht im JSON-Körper, auch bei GET. fetch() in Node
 *    weist einen GET mit Körper ab ("Request with GET/HEAD method cannot
 *    have body"). Der Transport läuft deshalb über node:https.
 * 2. Die Prüfsumme ist der MD5 der BASE64-ZEICHENKETTE, nicht der Datei.
 *    Wer die Datei hasht, bekommt eine Ablehnung, die nach einem
 *    beschädigten Upload aussieht.
 */

export const LXP_BASIS = "https://api.letterxpress.de/v3";

/** LetterXpress nimmt höchstens 50 MB je PDF. */
export const LXP_GRENZE_BYTES = 50 * 1024 * 1024;

export type Einschreiben = "einwurf" | "uebergabe" | "kein";
export type LxpModus = "test" | "live";

export interface LxpZugang {
  benutzer: string;
  schluessel: string;
}

export interface Auftragsoptionen {
  einschreiben: Einschreiben;
  farbe: boolean;
  duplex: boolean;
  /** Erscheint im LetterXpress-Konto am Auftrag. Höchstens 255 Zeichen. */
  notiz: string;
}

/** r1 = Einwurf-Einschreiben, r2 = Übergabe-Einschreiben (LXP-Doku). */
const EINSCHREIBEN_CODE: Record<Exclude<Einschreiben, "kein">, string> = {
  einwurf: "r1",
  uebergabe: "r2",
};

/**
 * Der Körper eines Druckauftrags (POST /printjobs), ohne Anmeldung.
 *
 * Einschreiben geht laut Dokumentation nur national. Darum steht hier
 * "national" fest und nicht "auto": Ein Brief ins Ausland mit
 * Einschreiben würde abgelehnt -- und ohne Einschreiben ginge er als
 * einfacher Brief, ohne dass es jemand merkt.
 */
export function baueAuftrag(pdf: Uint8Array, o: Auftragsoptionen) {
  const base64 = Buffer.from(pdf).toString("base64");
  const letter: Record<string, unknown> = {
    base64_file: base64,
    base64_file_checksum: createHash("md5").update(base64).digest("hex"),
    specification: {
      color: o.farbe ? "4" : "1",
      mode: o.duplex ? "duplex" : "simplex",
      shipping: "national",
    },
    notice: o.notiz.slice(0, 255),
  };
  if (o.einschreiben !== "kein") {
    letter.registered = EINSCHREIBEN_CODE[o.einschreiben];
  }
  return { letter };
}

/** Was aus einer Auftragsantwort gebraucht wird. */
export interface Auftragsstand {
  jobId: number | null;
  /** Status des Auftrags bei LetterXpress: queue, hold, done, canceled, draft. */
  lxpStatus: string | null;
  /** Summe der Positionen, netto, wie LetterXpress sie meldet. */
  kosten: number | null;
  /** Die Anschrift, die LetterXpress im Fenster gelesen hat. */
  erkannteAnschrift: string | null;
  sendungsnummer: string | null;
  zustellstatus: string | null;
}

function zahl(w: unknown): number | null {
  if (w === null || w === undefined || w === "") return null;
  const n = typeof w === "number" ? w : Number(String(w).replace(",", "."));
  return Number.isFinite(n) ? n : null;
}

/**
 * Liest eine Auftragsantwort (POST /printjobs oder GET /printjobs/{id}).
 *
 * Bewusst nachsichtig: Fehlende Felder werden null, nicht geraten. Ein
 * Brief hat bei LetterXpress eine Position ("item") je Empfänger; hier
 * ist es immer genau einer, gelesen wird trotzdem jede.
 */
export function leseAuftrag(antwort: unknown): Auftragsstand {
  const data = (antwort as { data?: Record<string, unknown> } | null)?.data ?? {};
  const items = Array.isArray(data.items) ? (data.items as Record<string, unknown>[]) : [];

  let kosten: number | null = null;
  for (const i of items) {
    const b = zahl(i.amount);
    if (b !== null) kosten = Math.round(((kosten ?? 0) + b) * 100) / 100;
  }
  const erster = (feld: string) => {
    for (const i of items) {
      const w = i[feld];
      if (typeof w === "string" && w.trim() !== "") return w.trim();
    }
    return null;
  };

  return {
    jobId: zahl(data.id),
    lxpStatus: typeof data.status === "string" ? data.status : null,
    kosten,
    erkannteAnschrift: erster("address"),
    sendungsnummer: erster("tracking_code"),
    zustellstatus: erster("tracking_status"),
  };
}

export type Briefstatus =
  | "uebermittelt"
  | "versendet"
  | "zugestellt"
  | "fehler";

/**
 * Leitet aus dem Stand bei LetterXpress den eigenen Status ab.
 *
 * "zugestellt" nur, wenn die Sendungsverfolgung es sagt. Der Text kommt
 * von der Post und ist nicht festgelegt; gesucht wird deshalb nach dem
 * Wort, und eine Meldung wie "konnte nicht zugestellt werden" zählt
 * ausdrücklich NICHT -- sie ist das Gegenteil.
 */
export function deuteStand(s: Auftragsstand): Briefstatus {
  if (s.lxpStatus === "canceled") return "fehler";
  const z = (s.zustellstatus ?? "").toLowerCase();
  if (z.includes("zugestellt") && !/nicht\s+zugestellt/.test(z)) return "zugestellt";
  if (s.lxpStatus === "done" || s.sendungsnummer) return "versendet";
  return "uebermittelt";
}

/** Ist dieser Status endgültig, sodass nicht mehr nachgefragt werden muss? */
export function istAbgeschlossen(status: string): boolean {
  return status === "zugestellt" || status === "fehler" || status === "verworfen";
}

// ---------------------------------------------------------------------------
// Transport
// ---------------------------------------------------------------------------

export class LxpFehler extends Error {
  constructor(
    message: string,
    /** HTTP-Status, 0 wenn keine Antwort kam. */
    readonly status: number,
    /**
     * Kam die Anfrage womöglich an? Bei einem Abbruch nach dem Absenden
     * lässt sich nicht sagen, ob LetterXpress den Auftrag angenommen hat.
     * Wer dann "nochmal" drückt, bezahlt womöglich zwei Briefe.
     */
    readonly ungewiss: boolean,
  ) {
    super(message);
    this.name = "LxpFehler";
  }
}

export type Transport = (
  methode: "GET" | "POST",
  pfad: string,
  koerper: unknown,
) => Promise<unknown>;

/** Der echte Transport. Siehe Eigenheit 1 oben. */
export const httpsTransport: Transport = (methode, pfad, koerper) =>
  new Promise((ok, nichtOk) => {
    const daten = Buffer.from(JSON.stringify(koerper), "utf8");
    let abgeschickt = false;
    const req = request(
      LXP_BASIS + pfad,
      {
        method: methode,
        headers: {
          "Content-Type": "application/json",
          Accept: "application/json",
          "Content-Length": String(daten.length),
        },
        timeout: 120_000,
      },
      (res) => {
        const teile: Buffer[] = [];
        res.on("data", (t: Buffer) => teile.push(t));
        res.on("end", () => {
          const text = Buffer.concat(teile).toString("utf8");
          const status = res.statusCode ?? 0;
          let json: unknown = null;
          try {
            json = JSON.parse(text);
          } catch {
            /* unten gemeldet */
          }
          if (status < 200 || status >= 300 || json === null) {
            const meldung =
              (json as { message?: string } | null)?.message ?? text.slice(0, 300);
            nichtOk(new LxpFehler(`LetterXpress ${status}: ${meldung}`, status, false));
            return;
          }
          ok(json);
        });
      },
    );
    req.on("timeout", () => req.destroy(new Error("Zeitüberschreitung")));
    req.on("error", (e) =>
      nichtOk(
        new LxpFehler(
          `Keine Antwort von LetterXpress: ${e.message}`,
          0,
          // Ist der Körper ganz hinaus, kann der Auftrag angekommen sein.
          abgeschickt,
        ),
      ),
    );
    req.write(daten, () => {
      abgeschickt = true;
    });
    req.end();
  });

function anmeldung(z: LxpZugang, modus: LxpModus) {
  return { auth: { username: z.benutzer, apikey: z.schluessel, mode: modus } };
}

export async function guthaben(
  z: LxpZugang,
  t: Transport = httpsTransport,
): Promise<{ betrag: number | null; waehrung: string }> {
  const a = (await t("GET", "/balance", anmeldung(z, "live"))) as {
    data?: { balance?: unknown; currency?: string };
  };
  return { betrag: zahl(a?.data?.balance), waehrung: a?.data?.currency ?? "EUR" };
}

/**
 * Übermittelt einen Brief. Im Modus "test" landet er nur im Postkorb von
 * LetterXpress (7 Tage), gedruckt wird nichts.
 */
export async function uebermittle(
  z: LxpZugang,
  pdf: Uint8Array,
  o: Auftragsoptionen,
  modus: LxpModus,
  t: Transport = httpsTransport,
): Promise<Auftragsstand> {
  if (pdf.byteLength > LXP_GRENZE_BYTES) {
    throw new LxpFehler("Die Datei ist größer als 50 MB.", 0, false);
  }
  const antwort = await t("POST", "/printjobs", {
    ...anmeldung(z, modus),
    ...baueAuftrag(pdf, o),
  });
  const stand = leseAuftrag(antwort);
  if (stand.jobId === null) {
    throw new LxpFehler(
      "LetterXpress hat keine Auftragsnummer zurückgegeben. Bitte im " +
        "LetterXpress-Konto nachsehen, ob der Brief dort liegt.",
      200,
      true,
    );
  }
  return stand;
}

export async function auftrag(
  z: LxpZugang,
  jobId: number,
  modus: LxpModus,
  t: Transport = httpsTransport,
): Promise<Auftragsstand> {
  return leseAuftrag(await t("GET", `/printjobs/${jobId}`, anmeldung(z, modus)));
}
