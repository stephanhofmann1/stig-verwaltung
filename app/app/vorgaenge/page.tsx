import { NeuerVorgangKnopf } from "@/components/NeuerVorgang";
import Link from "next/link";
import { query } from "@/lib/db";
import { objektSicht } from "@/lib/objektsicht";
import { KATEGORIE_LABEL, type Kategorie, type VorgangStatus } from "@/lib/typen";
import { heuteIso, listenzeit } from "@/lib/formate";
import { initialen, vorschau } from "@/lib/mailtext";
import { fristAngabe } from "@/lib/vorgangslage";

export const dynamic = "force-dynamic";

/**
 * Die Vorgänge -- geordnet nach dem, was zu tun ist.
 *
 * NEU GEORDNET AM 01.12.2026
 *
 * Bisher eine einzige Liste, erledigte unten, je Zeile Nummer, Betreff,
 * Kontakt, Kategorie, Nachrichtenzahl und Status. Was in der letzten Mail
 * stand, sah man erst in der Akte, und ob man selbst dran ist, musste man
 * aus zwei Pillen zusammensetzen.
 *
 * Jetzt vier Gruppen, in der Reihenfolge der Arbeit:
 *   Zu entscheiden   eine Antwort der KI liegt bereit -- ein Klick
 *   Offen            hier muss jemand selbst etwas tun
 *   Wartet           die andere Seite ist dran
 *   Erledigt         zugeklappt
 * und je Zeile, wie in Mail, der Anfang der letzten Nachricht.
 */

interface Zeile {
  id: string;
  nummer: number;
  betreff: string;
  kategorie: Kategorie;
  status: VorgangStatus;
  heikel: boolean;
  frist: string | null;
  geaendert_am: string;
  kontakt_name: string | null;
  objekt_name: string | null;
  einheit_name: string | null;
  anzahl_nachrichten: number;
  offene_entwuerfe: number;
  letzte_richtung: "ein" | "aus" | null;
  letzte_von: string | null;
  letzte_text: string | null;
  letzte_am: string | null;
}

type Gruppe = { schluessel: string; titel: string; zeilen: Zeile[] };

export default async function Vorgaenge() {
  const { gewaehlt } = await objektSicht();

  const zeilen = await query<Zeile>(
    `
    SELECT v.id, v.nummer, v.betreff, v.kategorie, v.status, v.heikel,
           v.frist::text, v.geaendert_am,
           k.anzeigename AS kontakt_name,
           o.name AS objekt_name,
           e.bezeichnung AS einheit_name,
           (SELECT count(*) FROM nachricht n
             WHERE n.vorgang_id = v.id AND n.status <> 'verworfen')::int
             AS anzahl_nachrichten,
           (SELECT count(*) FROM nachricht n
             WHERE n.vorgang_id = v.id AND n.status = 'entwurf')::int
             AS offene_entwuerfe,
           l.richtung AS letzte_richtung,
           l.von_name AS letzte_von,
           l.koerper_text AS letzte_text,
           COALESCE(l.gesendet_am, l.empfangen_am, l.angelegt_am) AS letzte_am
      FROM vorgang v
      LEFT JOIN kontakt k ON k.id = v.kontakt_id
      LEFT JOIN objekt o ON o.id = v.objekt_id
      LEFT JOIN einheit e ON e.id = v.einheit_id
      -- Die juengste Nachricht, die kein Entwurf ist: Ihr Anfang steht
      -- als Vorschau in der Zeile. Gekuerzt, weil die Vorschau nur den
      -- neuen Teil braucht -- der Rest ist meist der zitierte Verlauf.
      LEFT JOIN LATERAL (
        SELECT n.richtung, n.von_name, left(n.koerper_text, 4000) AS koerper_text,
               n.gesendet_am, n.empfangen_am, n.angelegt_am
          FROM nachricht n
         WHERE n.vorgang_id = v.id AND n.status NOT IN ('verworfen', 'entwurf')
         ORDER BY n.angelegt_am DESC
         LIMIT 1
      ) l ON true
     -- Vorgaenge OHNE Objekt bleiben stehen, wie im Cockpit und in der
     -- Ablage: "ohne Objekt" heisst nicht "gehoert einem anderen Haus",
     -- sondern "noch keinem zugeordnet" -- und das ist meist die
     -- frischeste Post, also die, die am ehesten Arbeit macht.
     WHERE ($1::uuid IS NULL OR v.objekt_id = $1 OR v.objekt_id IS NULL)
     ORDER BY (v.status = 'erledigt'), v.geaendert_am DESC
     LIMIT 200
  `,
    [gewaehlt?.id ?? null],
  );

  const heute = heuteIso();
  const gruppen: Gruppe[] = [
    {
      schluessel: "entscheiden",
      titel: "Zu entscheiden",
      zeilen: zeilen.filter((z) => z.status !== "erledigt" && z.offene_entwuerfe > 0),
    },
    {
      schluessel: "offen",
      titel: "Offen",
      zeilen: zeilen.filter((z) => z.status === "offen" && z.offene_entwuerfe === 0),
    },
    {
      schluessel: "wartet",
      titel: "Wartet auf Antwort",
      zeilen: zeilen.filter((z) => z.status === "wartet" && z.offene_entwuerfe === 0),
    },
  ];
  const erledigt = zeilen.filter((z) => z.status === "erledigt");
  const offen = zeilen.filter((z) => z.status === "offen").length;
  const wartet = zeilen.filter((z) => z.status === "wartet").length;

  return (
    <>
      <div className="titelzeile">
        <h1>{gewaehlt ? `Vorgänge — ${gewaehlt.name}` : "Vorgänge"}</h1>
        <span className="titel-rechts">
          <span className="zaehler ziffern">
            {offen} offen{wartet > 0 ? ` · ${wartet} wartet` : ""}
          </span>
          {/* Selbst etwas anstossen: Handwerker anfragen, einer Behoerde
              schreiben, Mieter informieren -- mit KI ausgefuellt
              (components/NeuerVorgang.tsx). */}
          <NeuerVorgangKnopf />
        </span>
      </div>

      {zeilen.length === 0 ? (
        <div className="leer">
          <strong>Noch keine Vorgänge</strong>
          Sobald die erste Mail an die Verwaltung ankommt, legt sie sich hier
          als Vorgang ab.
        </div>
      ) : (
        <>
          {gruppen.every((g) => g.zeilen.length === 0) && (
            <p className="liste-ruhe">Alles erledigt. Nichts wartet auf dich.</p>
          )}

          {gruppen
            .filter((g) => g.zeilen.length > 0)
            .map((g) => (
              <section key={g.schluessel} className="vorgangsgruppe" data-gruppe={g.schluessel}>
                <h2>
                  {g.titel} <span className="zaehler ziffern">{g.zeilen.length}</span>
                </h2>
                <div className="vorgangsliste">
                  {g.zeilen.map((z) => (
                    <VorgangZeile key={z.id} z={z} heute={heute} ohneHaus={!!gewaehlt} />
                  ))}
                </div>
              </section>
            ))}

          {erledigt.length > 0 && (
            <details className="vorgangsgruppe" data-gruppe="erledigt">
              <summary>
                <h2>
                  Erledigt <span className="zaehler ziffern">{erledigt.length}</span>
                </h2>
              </summary>
              <div className="vorgangsliste">
                {erledigt.map((z) => (
                  <VorgangZeile key={z.id} z={z} heute={heute} ohneHaus={!!gewaehlt} />
                ))}
              </div>
            </details>
          )}
        </>
      )}
    </>
  );
}

/**
 * Eine Zeile wie in Mail: links der Kreis mit den Initialen, oben der
 * Betreff und die Zeit, darunter wer zuletzt was geschrieben hat, ganz
 * unten wo und was -- und die Pillen, die eine Handlung verlangen.
 */
function VorgangZeile({
  z,
  heute,
  ohneHaus,
}: {
  z: Zeile;
  heute: string;
  /** Ist oben ein Haus gewaehlt, steht es nicht noch einmal in jeder Zeile. */
  ohneHaus: boolean;
}) {
  const wer = z.kontakt_name ?? z.letzte_von ?? null;
  const text = z.letzte_text ? vorschau(z.letzte_text, 180) : null;
  const zuletztWir = z.letzte_richtung === "aus";
  const frist =
    z.frist && z.status !== "erledigt" ? fristAngabe(z.frist, heute) : null;
  const ort = [ohneHaus ? null : z.objekt_name, z.einheit_name].filter(Boolean).join(" · ");

  return (
    <Link
      href={`/vorgang/${z.id}`}
      className="vorgangszeile"
      data-status={z.status}
    >
      <span className="absenderkreis" aria-hidden="true">
        {initialen(wer ?? z.betreff)}
      </span>
      <span className="vorgangszeile-titel">{z.betreff}</span>
      <time className="zeit" dateTime={new Date(z.letzte_am ?? z.geaendert_am).toISOString()}>
        {listenzeit(z.letzte_am ?? z.geaendert_am)}
      </time>
      <span className="vorgangszeile-text">
        {text ? (
          <>
            <span className="vorgangszeile-wer">
              {zuletztWir ? "Wir" : (wer ?? "Unbekannt")}:
            </span>{" "}
            {text}
          </>
        ) : (
          <span className="vorgangszeile-wer">{wer ?? "Noch keine Nachricht"}</span>
        )}
      </span>
      <span className="vorgangszeile-fuss">
        {z.offene_entwuerfe > 0 && z.status !== "erledigt" && (
          <span className="marker" data-art="agent">
            Antwort bereit
          </span>
        )}
        {z.heikel && z.status !== "erledigt" && (
          <span className="marker" data-art="heikel">
            Heikel
          </span>
        )}
        {frist && frist.draengt && (
          <span className="marker" data-art={frist.vorbei ? "fehl" : "warn"}>
            {frist.text}
          </span>
        )}
        {ort && <span>{ort}</span>}
        <span>{KATEGORIE_LABEL[z.kategorie]}</span>
      </span>
    </Link>
  );
}
