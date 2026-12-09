/**
 * Sofort-Entwurf für WhatsApp (09.12.2026).
 *
 * WARUM
 *
 * Mails holt der Zeitplaner zweimal am Tag (aufgaben.sh), danach schreibt
 * der Agent seine Entwürfe. Für WhatsApp ist das zu langsam: Meta lässt frei
 * formulierte Antworten nur bis 24 Stunden nach der letzten Nachricht des
 * Gegenübers zu (lib/whatsapp.ts). Schreibt ein Mieter um 19 Uhr, läge der
 * Entwurf erst am nächsten Morgen in der Freigabe -- und das Fenster wäre
 * halb verbraucht.
 *
 * WIE
 *
 * Nach jeder eingegangenen WhatsApp wartet die Plattform kurz
 * (WARTEZEIT_MS). Schreibt das Gegenüber in der Zeit weiter -- im Chat
 * kommt "Hallo", "die Heizung ist kalt", "seit gestern" in drei Stücken --,
 * beginnt die Wartezeit von vorn. Danach:
 *
 *   - kein offener Entwurf im Vorgang   -> der Agent schreibt einen
 *     (bearbeiteVorgang, mit dem ganzen Verlauf)
 *   - ein Entwurf des Agenten, den kein Mensch angefasst hat
 *                                        -> eine neue Fassung, die den
 *     neuen Stand beantwortet (erzeugeNeuMitAnweisung; die alte Fassung
 *     bleibt in der Historie)
 *   - ein Entwurf, an dem ein Mensch geschrieben hat
 *                                        -> nichts. Sein Text bleibt.
 *
 * WAS NICHT
 *
 * Diese Datei sendet nichts. Sie importiert weder lib/versand.ts noch den
 * Versandteil von lib/whatsapp.ts -- geprüft in tests/whatsapp.test.ts.
 * Was der Agent schreibt, liegt in der Freigabe, bis ein Mensch klickt.
 *
 * Die Wartezeit lebt im Speicher des Servers. Startet er in diesen
 * Sekunden neu, fängt der Lauf des Zeitplaners den Vorgang auf
 * (offeneFaelle in lib/agent.ts kennt WhatsApp-Gespräche).
 */

import { one } from "./db";
import { mitMandant } from "./mandant";
import { bearbeiteVorgang, erzeugeNeuMitAnweisung, type Holer } from "./agent";

/** So lange wird nach der letzten Nachricht gewartet. */
export const WARTEZEIT_MS = 20_000;

/** Die Anweisung, unter der die neue Fassung in der Historie steht. */
export const NEUE_NACHRICHT =
  "Inzwischen hat das Gegenüber weitergeschrieben. Beantworte alles, was " +
  "seit der letzten Nachricht der Verwaltung offen ist.";

export type Sofortentwurf =
  | { was: "neu"; nachricht_id: string }
  | { was: "ueberarbeitet"; nachricht_id: string }
  | { was: "nichts"; grund: string };

/**
 * Schreibt oder überarbeitet den Entwurf eines WhatsApp-Vorgangs. Läuft
 * unter dem Mandanten des Aufrufers.
 */
export async function entwirfWhatsappAntwort(
  vorgangId: string,
  opts: { holen?: Holer } = {},
): Promise<Sofortentwurf> {
  const v = await one<{ status: string }>(`SELECT status FROM vorgang WHERE id = $1`, [vorgangId]);
  if (!v) return { was: "nichts", grund: "Vorgang nicht gefunden." };
  if (v.status !== "offen") return { was: "nichts", grund: `Der Vorgang steht auf „${v.status}“.` };

  const entwurf = await one<{
    id: string;
    verfasst_von: string | null;
    entwurf_quelle: string | null;
    neuer_eingang: boolean;
  }>(
    `SELECT n.id, n.verfasst_von, n.entwurf_quelle,
            EXISTS (SELECT 1 FROM nachricht e
                     WHERE e.vorgang_id = n.vorgang_id AND e.richtung = 'ein'
                       AND e.angelegt_am > coalesce(
                             (SELECT max(f.angelegt_am) FROM entwurf_fassung f
                               WHERE f.nachricht_id = n.id),
                             n.angelegt_am)) AS neuer_eingang
       FROM nachricht n
      WHERE n.vorgang_id = $1 AND n.richtung = 'aus' AND n.status = 'entwurf'
      ORDER BY n.angelegt_am DESC
      LIMIT 1`,
    [vorgangId],
  );

  if (!entwurf) {
    // Schon beantwortet (in der Wartezeit von Hand gesendet)? Dann nicht.
    const b = await one<{ beantwortet: boolean }>(
      `SELECT EXISTS (
                SELECT 1 FROM nachricht a
                 WHERE a.vorgang_id = $1 AND a.richtung = 'aus' AND a.status = 'gesendet'
                   AND a.angelegt_am > (SELECT max(e.angelegt_am) FROM nachricht e
                                         WHERE e.vorgang_id = $1 AND e.richtung = 'ein')
              ) AS beantwortet`,
      [vorgangId],
    );
    if (b?.beantwortet) return { was: "nichts", grund: "Die letzte Nachricht ist schon beantwortet." };
    const r = await bearbeiteVorgang(vorgangId);
    if (r?.entwurf && r.nachricht_id) return { was: "neu", nachricht_id: r.nachricht_id };
    return { was: "nichts", grund: r?.grund ?? "Kein Entwurf entstanden." };
  }
  if (entwurf.verfasst_von !== "agent" || entwurf.entwurf_quelle === "mensch") {
    return { was: "nichts", grund: "Am Entwurf hat ein Mensch geschrieben – er bleibt, wie er ist." };
  }
  if (!entwurf.neuer_eingang) {
    return { was: "nichts", grund: "Der Entwurf kennt schon die letzte Nachricht." };
  }

  const r = await erzeugeNeuMitAnweisung({
    nachrichtId: entwurf.id,
    anweisung: NEUE_NACHRICHT,
    wer: "agent",
    holen: opts.holen,
  });
  if (r?.ok) return { was: "ueberarbeitet", nachricht_id: entwurf.id };
  return { was: "nichts", grund: r?.fehler ?? "Die neue Fassung ist nicht entstanden." };
}

// ---------------------------------------------------------------------------
// Warten, bis das Gegenüber fertig geschrieben hat
// ---------------------------------------------------------------------------

const geplant = new Map<string, ReturnType<typeof setTimeout>>();
// Ein Lauf nach dem anderen, nie zwei gleichzeitig: Zwei Läufe für
// denselben Vorgang fänden beide "kein Entwurf" und legten zwei an.
let kette: Promise<unknown> = Promise.resolve();

/**
 * Merkt einen Vorgang für den Sofort-Entwurf vor. Ein zweiter Aufruf für
 * denselben Vorgang innerhalb der Wartezeit verschiebt den Lauf.
 */
export function planeWhatsappEntwurf(
  mandant: string,
  vorgangId: string,
  warten: number = WARTEZEIT_MS,
): void {
  const schluessel = `${mandant}:${vorgangId}`;
  const alt = geplant.get(schluessel);
  if (alt) clearTimeout(alt);
  geplant.set(
    schluessel,
    setTimeout(() => {
      geplant.delete(schluessel);
      kette = kette
        .then(() => mitMandant(mandant, () => entwirfWhatsappAntwort(vorgangId)))
        .then((r) =>
          console.log(
            `[whatsapp] Entwurf für ${vorgangId}: ${r.was}${r.was === "nichts" ? ` (${r.grund})` : ""}`,
          ),
        )
        .catch((f) => console.error(`[whatsapp] Entwurf für ${vorgangId} gescheitert: ${(f as Error).message}`));
    }, warten),
  );
}

/** Wie viele Vorgänge gerade warten -- für Tests. */
export function wartendeEntwuerfe(): number {
  return geplant.size;
}
