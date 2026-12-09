import { Anhaenge, type AnhangAnzeige } from "@/components/Anhaenge";
import { ZeichenKlammer } from "@/components/Zeichen";
import { initialen, vorschau, zerlegeMail } from "@/lib/mailtext";
import { verlaufszeit, zeitLang } from "@/lib/formate";

/**
 * Eine Nachricht im Verlauf der Akte -- wie eine Mail in einer
 * Konversation in Apple Mail.
 *
 * Zugeklappt ist sie eine Zeile: Absender, Zeit, der Anfang des Textes.
 * Aufgeklappt steht nur, was in dieser Nachricht neu ist; der
 * mitgeschickte Verlauf und die Signatur liegen darunter zum Aufklappen
 * (lib/mailtext.ts). Ohne JavaScript: <details> kann das selbst.
 *
 * Nur lesen. Was empfangen oder gesendet wurde, bleibt in der Akte so
 * stehen -- darum zeigt <Anhaenge> hier keinen Knopf zum Entfernen.
 */

export interface NachrichtDaten {
  id: string;
  richtung: "ein" | "aus";
  kanal: string;
  von_email: string;
  von_name: string | null;
  an_emails: string[];
  koerper_text: string;
  verfasst_von: "agent" | "mensch" | null;
  empfangen_am: string | null;
  gesendet_am: string | null;
  angelegt_am: string;
  /** Nur WhatsApp (db/048): Nummer und was Meta zur Zustellung meldet. */
  an_telefon?: string | null;
  zustellung?: string | null;
  zustellung_fehler?: string | null;
}

/** Was Meta zu einer gesendeten WhatsApp meldet, als Schild. */
const ZUSTELLUNG: Record<string, { text: string; art: string }> = {
  gesendet: { text: "gesendet", art: "info" },
  zugestellt: { text: "zugestellt", art: "gut" },
  gelesen: { text: "gelesen", art: "gut" },
  fehlgeschlagen: { text: "nicht zugestellt", art: "fehl" },
};

export function Nachricht({
  n,
  offen,
  anhaenge,
}: {
  n: NachrichtDaten;
  offen: boolean;
  anhaenge: AnhangAnzeige[];
}) {
  const teile = zerlegeMail(n.koerper_text);
  const name =
    n.richtung === "ein"
      ? n.von_name?.trim() || n.von_email
      : n.von_name?.trim() || "Verwaltung";
  // pg liefert timestamptz als Date. Ins Attribut gehoert eine feste
  // Zeichenkette -- Date.toString() faellt im Browser anders aus als auf
  // dem Server, und React meldet dann einen Widerspruch beim Hydrieren.
  const zeit = new Date(n.gesendet_am ?? n.empfangen_am ?? n.angelegt_am).toISOString();
  // Hängt eine Datei wirklich an, steht sie unten zum Öffnen. Die Zeile
  // "[Anhänge: …]" im Text nennt dann nur dieselben Namen noch einmal.
  const nurNamen = anhaenge.length === 0 ? teile.anhaenge : [];
  const anzahlAnhaenge = anhaenge.length || teile.anhaenge.length;

  return (
    <details className="nachricht" data-richtung={n.richtung} open={offen}>
      <summary>
        <span className="absenderkreis" aria-hidden="true">
          {initialen(name)}
        </span>
        <span className="nachricht-zeile">
          <span className="absender">{name}</span>
          <span className="nachricht-zeichen">
            {n.kanal === "whatsapp" && (
              <span className="marker" data-art="whatsapp">
                WhatsApp
              </span>
            )}
            {n.kanal === "whatsapp" && n.richtung === "aus" && n.zustellung && ZUSTELLUNG[n.zustellung] && (
              <span
                className="marker"
                data-art={ZUSTELLUNG[n.zustellung].art}
                title={n.zustellung_fehler ?? undefined}
              >
                {ZUSTELLUNG[n.zustellung].text}
              </span>
            )}
            {n.richtung === "aus" && n.verfasst_von === "agent" && (
              <span className="marker" data-art="agent">
                KI-Entwurf
              </span>
            )}
            {anzahlAnhaenge > 0 && (
              <span className="klammer" title={`${anzahlAnhaenge} Anhang/Anhänge`}>
                <ZeichenKlammer />
                <span className="ziffern">{anzahlAnhaenge}</span>
              </span>
            )}
          </span>
          <time className="zeit" dateTime={zeit} title={zeitLang(zeit)}>
            {verlaufszeit(zeit)}
          </time>
          <span className="nachricht-vorschau">{vorschau(n.koerper_text)}</span>
          {n.richtung === "aus" && n.an_emails.length > 0 && (
            <span className="nachricht-an">an {n.an_emails.join(", ")}</span>
          )}
          {n.richtung === "aus" && n.an_emails.length === 0 && n.an_telefon && (
            <span className="nachricht-an">an {n.an_telefon}</span>
          )}
        </span>
      </summary>

      <div className="nachricht-koerper">
        {teile.text ? (
          <p className="eintrag-text">{teile.text}</p>
        ) : (
          <p className="eintrag-text hinweis">Ohne Text.</p>
        )}

        {teile.signatur && (
          <details className="mailteil">
            <summary>Signatur</summary>
            <p className="eintrag-text">{teile.signatur}</p>
          </details>
        )}

        {teile.zitat && (
          <details className="mailteil">
            <summary>Zitierter Verlauf</summary>
            <p className="eintrag-text">{teile.zitat}</p>
          </details>
        )}

        {nurNamen.length > 0 && (
          <p className="anhang-namen" title="In der Mail genannt, nicht als Datei abgelegt">
            <ZeichenKlammer />
            {nurNamen.join(" · ")}
          </p>
        )}

        <Anhaenge nachrichtId={n.id} aenderbar={false} anfang={anhaenge} />
      </div>
    </details>
  );
}
