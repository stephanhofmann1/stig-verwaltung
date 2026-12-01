import { NeuerVorgangKnopf } from "@/components/NeuerVorgang";
import { VorgangZeile } from "@/components/VorgangZeile";
import { query } from "@/lib/db";
import { objektSicht } from "@/lib/objektsicht";
import { heuteIso } from "@/lib/formate";
import {
  VORGANG_REIHENFOLGE,
  VORGANG_ZEILE_SQL,
  type VorgangZeileDaten,
} from "@/lib/vorgangsliste";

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

type Zeile = VorgangZeileDaten;

type Gruppe = { schluessel: string; titel: string; zeilen: Zeile[] };

export default async function Vorgaenge() {
  const { gewaehlt } = await objektSicht();

  const zeilen = await query<Zeile>(
    `${VORGANG_ZEILE_SQL}
     -- Vorgaenge OHNE Objekt bleiben stehen, wie im Cockpit und in der
     -- Ablage: "ohne Objekt" heisst nicht "gehoert einem anderen Haus",
     -- sondern "noch keinem zugeordnet" -- und das ist meist die
     -- frischeste Post, also die, die am ehesten Arbeit macht.
     WHERE ($1::uuid IS NULL OR v.objekt_id = $1 OR v.objekt_id IS NULL)
     ${VORGANG_REIHENFOLGE}
     LIMIT 200`,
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
