import Link from "next/link";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { buchungen, VERTRAGSHAUS, warteliste, zimmerliste } from "@/lib/zimmerbuchung";
import { heuteIso } from "@/lib/formate";
import { Buchungsverwaltung } from "@/components/Buchungsverwaltung";

export const dynamic = "force-dynamic";
export const metadata = { title: "Buchungen und Warteliste" };

/**
 * Zimmer anbieten, Buchungen verfolgen, Warteliste.
 *
 * Erreichbar über "Einheiten & Mieter". Von der Website-Verwaltung führt
 * "Zimmer anbieten" hierher und bringt Name und Adresse hinter dem # mit --
 * dieser Teil der Adresse verlässt den Browser nicht.
 */
export default async function BuchungenSeite() {
  const sitzung = await angemeldeteSitzung();
  const [liste, wartende, zimmer] = await Promise.all([buchungen(), warteliste(), zimmerliste()]);
  return (
    <>
      <div className="titelzeile">
        <h1>Buchungen und Warteliste</h1>
        <span className="zaehler ziffern">{wartende.length} auf der Warteliste</span>
      </div>
      <p className="hinweis">
        Du bietest einer Person ein Zimmer an. Vertrag, Unterschrift, Zahlungseingang und der Zugang am
        Einzugstag laufen danach von selbst.
      </p>
      <div className="knopfreihe">
        <Link href="/stammdaten" className="verweis">Einheiten &amp; Mieter</Link>
        <Link href="/mieterzugang" className="verweis">Mieterbereich einrichten</Link>
      </div>
      {zimmer.length === 0 ? (
        <div className="leer">
          <strong>Hier gibt es nichts zu buchen</strong>
          Online buchen geht nur für die WG-Zimmer der {VERTRAGSHAUS}. Wechsle in diesen Bereich.
        </div>
      ) : (
        <Buchungsverwaltung
          buchungen={liste} wartende={wartende} zimmer={zimmer} heute={heuteIso()}
          darf={sitzung?.rolle === "verwalter"}
        />
      )}
    </>
  );
}
