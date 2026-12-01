import { redirect } from "next/navigation";
import Link from "next/link";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { istBetreiber, letzteAenderungen, stand } from "@/lib/einstellungen";
import { ladeAutonomie } from "@/lib/posteingang";
import { Einstellungen, Selbststaendigkeit } from "@/components/Einstellungen";

export const dynamic = "force-dynamic";

/**
 * Einstellungen: ein Ort für alles, was die Verwaltung steuert.
 *
 * Vorher lag das verteilt: Weisungen unter System, Bankanbindung unter
 * System, die Server-Werte gar nicht in der Oberfläche, sondern in der
 * .env. Jetzt stehen hier
 *
 *   - die Selbstständigkeit des Posteingangs (für jeden Verwalter),
 *   - die Wege zu Weisungen, Bankanbindung, Automatik und Wünschen,
 *   - die Systemwerte (nur für den Betreiber, lib/einstellungen.ts).
 */
export default async function EinstellungenSeite() {
  const sitzung = await angemeldeteSitzung();
  if (!sitzung) redirect("/anmelden");
  if (sitzung.rolle === "mieter") redirect("/mieter");

  const betreiber = sitzung.rolle === "verwalter" && (await istBetreiber());
  const [autonomie, werte, aenderungen] = await Promise.all([
    ladeAutonomie(),
    betreiber ? stand() : Promise.resolve(null),
    betreiber ? letzteAenderungen() : Promise.resolve([]),
  ]);

  return (
    <>
      <div className="titelzeile">
        <h1>Einstellungen</h1>
      </div>

      <section className="abschnitt" id="selbststaendigkeit">
        <h2>Selbstständigkeit des Posteingangs</h2>
        <p className="hinweis">
          Je Schritt: Soll die KI fragen oder selbst handeln? Hat sie zehnmal hintereinander einen Vorschlag gemacht,
          den du unverändert angenommen hast, steht hier „Bereit“.
        </p>
        <Selbststaendigkeit anfang={autonomie} darfSchreiben={sitzung.rolle === "verwalter"} />
      </section>

      <section className="abschnitt">
        <h2>Weitere Bereiche</h2>
        <div className="register">
          <Link className="posten ohne-nummer" href="/weisungen">
            <span className="betreff">
              Weisungen<span className="unterzeile">Was bei jedem Entwurf der KI dauerhaft gilt; stille Kopie.</span>
            </span>
          </Link>
          <Link className="posten ohne-nummer" href="/bank">
            <span className="betreff">
              Bankanbindung<span className="unterzeile">Konten und automatischer Abruf der Umsätze.</span>
            </span>
          </Link>
          <Link className="posten ohne-nummer" href="/laeufe">
            <span className="betreff">
              Automatik<span className="unterzeile">Was nachts gelaufen ist und ob es geklappt hat.</span>
            </span>
          </Link>
          {betreiber && (
            <Link className="posten ohne-nummer" href="/wuensche">
              <span className="betreff">
                Weiterentwickeln<span className="unterzeile">Wünsche an die Software -- die KI setzt sie um, du übernimmst.</span>
              </span>
            </Link>
          )}
        </div>
      </section>

      {werte && (
        <section className="abschnitt">
          <h2>Systemwerte</h2>
          <p className="hinweis">
            Was hier steht, gilt sofort und hat Vorrang vor der Datei auf dem Server. Entfernen heißt: Es gilt wieder
            der Wert vom Server.
          </p>
          <Einstellungen anfang={werte.eintraege} schluesselDa={werte.schluesselDa} />
          {aenderungen.length > 0 && (
            <details className="abschnitt">
              <summary>Zuletzt geändert</summary>
              <table>
                <tbody>
                  {aenderungen.map((a, i) => (
                    <tr key={i}>
                      <td>{a.schluessel}</td>
                      <td>{a.aktion}</td>
                      <td>{a.wer}</td>
                      <td className="betrag">{new Date(a.wann).toLocaleString("de-DE", { timeZone: "Europe/Berlin" })}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </details>
          )}
        </section>
      )}
    </>
  );
}
