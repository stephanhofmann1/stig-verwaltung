import Link from "next/link";
import { aktenBezeichnung, BRIEF_STATUS_TEXT, type BriefZeile } from "@/lib/briefe";

/**
 * Was per Post hinausging -- am Mieter und am Vorgang dieselbe Liste.
 *
 * Seit dem 08.12.2026 bleibt ein versandter Brief nicht im Postausgang
 * stehen: Er liegt in den Akten (Korrespondenz/Postausgang), beim Mieter
 * und beim Vorgang, aus dem er kam. Dort zählt vor allem der Stand --
 * ob er bei der Post ist, ob er zugestellt wurde, mit welcher
 * Sendungsnummer. Das ist der Nachweis, falls jemand sagt, er habe
 * nichts bekommen.
 */
export function BriefListe({ briefe }: { briefe: BriefZeile[] }) {
  if (briefe.length === 0) return null;
  return (
    <>
      <table className="liste">
        <tbody>
          {briefe.map((b) => (
            <tr key={b.id}>
              <td>
                <a href={`/api/briefe/${b.id}`} target="_blank" rel="noreferrer">
                  {aktenBezeichnung(b)}
                </a>
                <div className="hinweis">
                  {b.einschreiben === "einwurf"
                    ? "Einwurf-Einschreiben"
                    : b.einschreiben === "uebergabe"
                      ? "Übergabe-Einschreiben"
                      : "einfacher Brief"}
                  {b.sendungsnummer && <> · Sendungsnummer {b.sendungsnummer}</>}
                </div>
              </td>
              <td>
                <strong>{BRIEF_STATUS_TEXT[b.status] ?? b.status}</strong>
                {b.zustellstatus && <div className="hinweis">{b.zustellstatus}</div>}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="hinweis">
        <Link href="/briefe">Zum Postausgang</Link>
      </p>
    </>
  );
}
