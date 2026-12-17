import Link from "next/link";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { one, query } from "@/lib/db";
import { objektSicht } from "@/lib/objektsicht";
import { zugangsstand } from "@/lib/mieterzugang";
import { Mieterzugang } from "@/components/Mieterzugang";
import { VertragsFreigabe, type VertragZeile } from "@/components/VertragsFreigabe";

export const dynamic = "force-dynamic";
export const metadata = { title: "Mieterbereich einrichten" };

/**
 * Wer kommt in den Mieterbereich, und was sieht er dort?
 *
 * Erreichbar über "Einheiten & Mieter". Kein eigener Menüpunkt: Die Seite
 * braucht man zum Einladen und danach nur noch selten.
 */
export default async function MieterzugangSeite() {
  const sitzung = await angemeldeteSitzung();
  const darf = sitzung?.rolle === "verwalter";
  const { gewaehlt } = await objektSicht();

  const [stand, vertraege, vermieter, haeuser] = await Promise.all([
    zugangsstand({ objekt: gewaehlt?.id }),
    query<VertragZeile>(
      `SELECT d.id, COALESCE(d.bezeichnung, d.dateiname) AS name, d.mieter_sichtbar AS sichtbar,
              k.anzeigename AS mieter, e.bezeichnung AS einheit, o.name AS objekt
         FROM dokument d
         JOIN mietverhaeltnis mv ON mv.id = d.mietverhaeltnis_id
         JOIN kontakt k ON k.id = mv.kontakt_id
         JOIN einheit e ON e.id = mv.einheit_id
         JOIN objekt  o ON o.id = e.objekt_id
        WHERE d.art = 'mietvertrag' AND mv.status <> 'beendet'
          AND (mv.ende IS NULL OR mv.ende >= current_date)
          AND ($1::uuid IS NULL OR o.id = $1)
        ORDER BY o.name, e.bezeichnung, name`,
      [gewaehlt?.id ?? null],
    ),
    one<{ name: string }>(`SELECT name FROM mandant WHERE id = aktueller_mandant()`),
    query<{ id: string; name: string; n: string }>(
      `SELECT o.id, o.name, (SELECT count(*) FROM hausinfo h WHERE h.objekt_id = o.id) AS n
         FROM objekt o WHERE ($1::uuid IS NULL OR o.id = $1) ORDER BY o.name`,
      [gewaehlt?.id ?? null],
    ),
  ]);

  const drin = stand.filter((z) => z.logins?.length && !z.gesperrt).length;
  const nachHaus = Map.groupBy(stand, (z) => z.objekt);

  return (
    <>
      <div className="titelzeile">
        <h1>Mieterbereich{gewaehlt ? `, ${gewaehlt.name}` : ""}</h1>
        <span className="zaehler ziffern">{drin} von {stand.length} angemeldet</span>
      </div>
      <p className="hinweis">
        Jeder Mieter bekommt seinen eigenen Link und trägt dort eine E-Mail-Adresse seiner Wahl ein.
        Verschickt wird nichts von selbst.
      </p>
      <div className="knopfreihe">
        <Link href="/stammdaten" className="verweis">Einheiten &amp; Mieter</Link>
        {haeuser.map((h) => (
          <Link key={h.id} href={`/objekt/${h.id}#hausinfos`} className="verweis">
            Hausinfos {h.name} ({h.n})
          </Link>
        ))}
      </div>

      {[...nachHaus].map(([haus, zeilen]) => (
        <section key={haus} className="abschnitt">
          <div className="titelzeile">
            <h2>{haus}</h2>
            <span className="zaehler ziffern">{zeilen.length}</span>
          </div>
          <div className="zugangsliste">
            {zeilen.map((z) => (
              <div className="karte" key={z.id}>
                <h3>
                  <Link href={`/mietverhaeltnis/${z.id}`}>{z.mieter}</Link>{" "}
                  <span className="hinweis">{z.einheit}</span>
                </h3>
                {darf && <Mieterzugang stand={z} absender={vermieter?.name ?? ""} />}
              </div>
            ))}
          </div>
        </section>
      ))}

      {darf && vertraege.length > 0 && (
        <section className="abschnitt">
          <div className="titelzeile">
            <h2>Mietverträge für die Mieter</h2>
            <span className="zaehler ziffern">
              {vertraege.filter((v) => v.sichtbar).length} von {vertraege.length} sichtbar
            </span>
          </div>
          <VertragsFreigabe vertraege={vertraege} />
        </section>
      )}
    </>
  );
}
