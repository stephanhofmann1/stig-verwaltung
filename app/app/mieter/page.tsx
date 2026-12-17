import { Fragment } from "react";
import { redirect } from "next/navigation";
import {
  uebersicht,
  vorgaenge,
  mietAnzeige,
  zahlungsstand,
} from "@/lib/mieter";
import { one } from "@/lib/db";
import { MieterMeldung } from "@/components/MieterMeldung";
import { MieterSprachwahl } from "@/components/MieterSprachwahl";
import { darfSehen, dokumenteFuer, mieterBezug } from "@/lib/dokumente";
import { hausinfosFuer, mieterSitzung } from "@/lib/mieterzugang";
import { mieterSprache } from "@/lib/mietersprache";
import { POSTEN_EN, TEXTE, type Sprache } from "@/lib/mietertexte";
import { fehlendeFelder, fehlendeFelderWgb, vertragsdaten } from "@/lib/vertragsdaten";

export const dynamic = "force-dynamic";
export const metadata = { title: "Mieterbereich" };

function euro(wert: string | null): string {
  if (!wert) return "—";
  return `${Number(wert).toLocaleString("de-DE", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })} €`;
}

const gebiet = (s: Sprache) => (s === "en" ? "en-GB" : "de-DE");

const monatName = (iso: string, s: Sprache) =>
  new Intl.DateTimeFormat(gebiet(s), { month: "long", year: "numeric" }).format(
    new Date(iso.slice(0, 10) + "T12:00:00Z"),
  );
const tagName = (iso: string, s: Sprache) =>
  new Date(iso.slice(0, 10) + "T12:00:00Z").toLocaleDateString(gebiet(s));

/** Adressen in Hausinfos anklickbar machen -- ohne HTML zu übernehmen. */
function mitVerweisen(text: string) {
  return text.split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)])/).map((teil, i) =>
    i % 2 === 1 ? (
      <a key={i} href={teil} target="_blank" rel="noreferrer">
        {teil.replace(/^https?:\/\//, "")}
      </a>
    ) : (
      teil
    ),
  );
}

/** Lassen sich die beiden erzeugten Dokumente wirklich erzeugen? */
async function erzeugbar(mv: string): Promise<{ vertrag: boolean; wgb: boolean }> {
  try {
    const d = await vertragsdaten(mv);
    return { vertrag: fehlendeFelder(d).length === 0, wgb: fehlendeFelderWgb(d).length === 0 };
  } catch (e) {
    console.error("[mieter] Vertragsdaten:", (e as Error).message);
    return { vertrag: false, wgb: false };
  }
}

/**
 * Die Dokumente, die der Mieter sehen darf.
 *
 * Geladen werden die seines Mietverhältnisses, seiner Einheit und seines
 * Objekts -- aber nur die mit gesetztem Haken. Was freigegeben ist,
 * entscheidet die Verwaltung beim Hochladen; hier wird es nur befolgt.
 */
async function freigegebeneDokumente(mietverhaeltnisId: string) {
  const bezug = await mieterBezug(mietverhaeltnisId);
  if (!bezug) return [];
  const alle = await dokumenteFuer({
    mietverhaeltnis_id: bezug.mietverhaeltnis,
    einheit_id: bezug.einheit,
    objekt_id: bezug.objekt,
  });
  // darfSehen und nicht nur der Haken: Ein Dokument der Einheit kann am
  // Mietverhältnis des Vormieters hängen. Die Route lehnt es ab, also
  // gehört auch sein Titel nicht in diese Liste.
  return alle.filter((d) => darfSehen(bezug, d));
}

export default async function Mieterbereich() {
  const sitzung = await mieterSitzung();
  if (!sitzung) redirect("/mieter/anmelden");
  const mv = sitzung.mietverhaeltnis;

  const [sprache, daten, faelle, schalter, dokumente, infos, kann] = await Promise.all([
    mieterSprache(),
    uebersicht(mv),
    vorgaenge(mv),
    one<{ zeigen: boolean }>(
      `SELECT mieter_sieht_zahlungen AS zeigen FROM mietverhaeltnis WHERE id = $1`,
      [mv],
    ),
    freigegebeneDokumente(mv),
    hausinfosFuer(mv),
    erzeugbar(mv),
  ]);
  if (!daten) redirect("/mieter/anmelden");
  // Aus, solange die Verwaltung Monate noch klärt (db/050).
  const stand = schalter?.zeigen ? await zahlungsstand(mv) : [];

  const t = TEXTE[sprache];
  // Inklusivmiete oder aufgeteilt? Die Entscheidung steckt in
  // lib/mieter.ts, damit sie ohne Datenbank prueffaehig ist.
  const miete = mietAnzeige(daten);
  const posten = (b: string) => (sprache === "en" ? (POSTEN_EN[b] ?? b) : b);

  // Der eingescannte, unterschriebene Vertrag geht vor. Den erzeugten gibt
  // es nur, wenn keiner da ist und er sich erzeugen lässt. Ein Verweis, der
  // ins Leere führt, steht hier nicht.
  const scan = dokumente.some((d) => d.art === "mietvertrag");
  const unterlagen = [
    ...(kann.vertrag && !scan ? [{ id: "v", name: t.vertrag, href: "/mieter/dokument/mietvertrag" }] : []),
    ...(kann.wgb ? [{ id: "w", name: t.wgb, href: "/mieter/dokument/wohnungsgeberbestaetigung" }] : []),
    ...dokumente.map((d) => ({
      id: d.id,
      name: d.bezeichnung ?? (d.art === "mietvertrag" ? t.vertrag : d.dateiname),
      href: `/api/dokumente/${d.id}`,
    })),
  ];

  return (
    <div className="mieterseite mieterbereich" lang={sprache}>
      <MieterSprachwahl sprache={sprache} />
      <h1>{t.hallo} {daten.anzeigename}</h1>
      <p className="hinweis">
        {daten.objekt}, {daten.einheit}
        {daten.etage ? `, ${daten.etage}` : ""}
      </p>

      {infos.length > 0 && (
        <section className="abschnitt">
          <h2>{t.haus}</h2>
          <div className="hausinfos">
            {infos.map((i, n) => (
              <details key={n}>
                <summary>{(sprache === "en" && i.titel_en) || i.titel}</summary>
                <p className="hausinfo-text">
                  {mitVerweisen((sprache === "en" && i.text_en) || i.text)}
                </p>
              </details>
            ))}
          </div>
        </section>
      )}

      <section className="abschnitt">
        <h2>{t.melden}</h2>
        <MieterMeldung sprache={sprache} />
      </section>

      {faelle.length > 0 && (
        <section className="abschnitt">
          <h2>{t.meldungen}</h2>
          <table>
            <tbody>
              {faelle.map((f) => (
                <tr key={f.referenz}>
                  <td>{f.betreff}</td>
                  <td className="zeit">
                    {f.status === "erledigt"
                      ? t.m_erledigt
                      : f.status === "wartet"
                        ? t.m_wartet
                        : t.m_offen}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="abschnitt">
        <h2>{t.unterlagen}</h2>
        {unterlagen.length === 0 ? (
          <p className="hinweis">{t.keineUnterlagen}</p>
        ) : (
          <ul className="unterlagen">
            {unterlagen.map((u) => (
              <li key={u.id}>
                <a href={u.href} target="_blank" rel="noreferrer">{u.name}</a>
              </li>
            ))}
          </ul>
        )}
        {kann.wgb && <p className="hinweis">{t.wgbWozu}</p>}
      </section>

      {stand.length > 0 && (
        <section className="abschnitt">
          <h2>{t.zahlungen}</h2>
          <table>
            <tbody>
              {stand.map((m) => (
                <tr key={m.monat}>
                  <td>{monatName(m.monat, sprache)}</td>
                  <td className={m.status === "offen" ? undefined : "hinweis"}>
                    {t[`st_${m.status}`]}
                    {m.status === "bezahlt" && m.gezahlt_am
                      ? ` ${t.am} ${tagName(m.gezahlt_am, sprache)}`
                      : ""}
                    {m.status === "teilweise"
                      ? ` (${euro(String(m.gezahlt))} ${t.von} ${euro(String(m.soll))})`
                      : ""}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {stand.some((m) => m.status === "nicht_abgeglichen") && (
            <p className="hinweis">{t.abgleichErklaerung}</p>
          )}
        </section>
      )}

      <section className="abschnitt">
        <h2>{t.mietverhaeltnis}</h2>
        <dl className="datenblatt">
          <dt className="hinweis">{t.anschrift}</dt>
          <dd>
            {daten.strasse}, {daten.plz} {daten.ort}
          </dd>
          <dt className="hinweis">{t.seit}</dt>
          <dd>{tagName(daten.beginn, sprache)}</dd>
          {miete.inklusiv ? (
            <>
              <dt className="hinweis">{t.miete}</dt>
              <dd>
                {euro(String(miete.summe))}
                <span className="hinweis"> ({t.inklusive})</span>
              </dd>
            </>
          ) : (
            <>
              {miete.posten.map((p) => (
                <Fragment key={p.bezeichnung}>
                  <dt className="hinweis">{posten(p.bezeichnung)}</dt>
                  <dd>{euro(String(p.betrag))}</dd>
                </Fragment>
              ))}
              {miete.posten.length > 1 && (
                <>
                  <dt className="hinweis">{t.zusammen}</dt>
                  <dd>
                    <strong>
                      {euro(miete.summe === null ? null : String(miete.summe))}
                    </strong>
                  </dd>
                </>
              )}
            </>
          )}
        </dl>
        {miete.summe !== null && <p className="hinweis">{t.faelligBis}</p>}
      </section>
    </div>
  );
}
