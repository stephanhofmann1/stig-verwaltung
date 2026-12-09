import Link from "next/link";
import { notFound } from "next/navigation";
import { anderswoGefunden } from "@/lib/anderswo";
import { AnderemBereich } from "@/components/AnderemBereich";
import { one, query } from "@/lib/db";
import { KATEGORIE_LABEL, STATUS_LABEL } from "@/lib/typen";
import type { Kategorie, VorgangStatus } from "@/lib/typen";
import { aktenzeichen, heuteIso, tag, zeitpunkt } from "@/lib/formate";
import { angemeldeteSitzung } from "@/lib/anmeldung";
import { entwurfNachziehbar, teileAkte } from "@/lib/vorgangstatus";
import { fristAngabe, lageDesVorgangs } from "@/lib/vorgangslage";
import { anhaengeZuMehreren } from "@/lib/anhaenge";
import { EntwurfKarte } from "@/components/EntwurfKarte";
import { BriefListe } from "@/components/BriefListe";
import { briefeZumVorgang } from "@/lib/briefe";
import { einordnungSatz, type HerkunftDaten } from "@/components/Herkunft";
import { Nachricht, type NachrichtDaten } from "@/components/Nachricht";
import type { AnhangAnzeige } from "@/components/Anhaenge";
import {
  EntwurfNachziehen,
  KategorieWahl,
  OhneAntwort,
  SperreWahl,
  StatusWahl,
  ZuordnungWahl,
  type ZuordnungAuswahl,
} from "@/components/VorgangSteuerung";

export const dynamic = "force-dynamic";

/**
 * Eine Vorgangsakte.
 *
 * NEU AUFGEBAUT AM 01.12.2026
 *
 * Die Akte "Angebot" mit fünf Mails war 10.800 Pixel lang, und "Erledigt"
 * stand ganz unten. Drei Gründe, drei Änderungen:
 *
 *   1. Jede Mail trug den ganzen bisherigen Verlauf als Zitat mit, dazu
 *      Signaturen und Leerzeilen aus der HTML-Umwandlung. Der Verlauf
 *      zeigt jetzt je Nachricht nur, was neu ist (lib/mailtext.ts);
 *      ältere Nachrichten stehen zugeklappt als eine Zeile da, wie eine
 *      Konversation in Apple Mail. Nichts davon ist weg -- ein Klick.
 *
 *   2. Der Zustand stand in vier Kästen an vier Stellen. Jetzt steht
 *      unter dem Titel ein Satz, der sagt, was dran ist
 *      (lib/vorgangslage.ts), und daneben der Status als Segmentschalter.
 *
 *   3. Kategorie, Sperre, Einordnung und die Liste der Änderungen sind
 *      Angaben ZUM Vorgang, keine Arbeit AN ihm. Sie stehen rechts in
 *      einer ruhigen Spalte (auf dem Telefon darunter), statt als
 *      Formularblock mit Erklärungsabsätzen unter dem Verlauf.
 *
 * Was bleibt, mit Absicht: Der Entwurf steht VOR dem Verlauf ("Zu
 * entscheiden", 07.11.2026). Wer die Akte öffnet, will antworten -- und
 * die Teilung in Entwürfe und Verlauf macht teileAkte() aus
 * lib/vorgangstatus.ts, damit keine Nachricht verschwindet und keine
 * doppelt steht.
 *
 * Alles wird hier auf dem Server geladen, in drei Abfragen. Der alte
 * Schalter holte sich seinen Stand nach dem Laden noch einmal selbst;
 * die Seite stand dann einen Moment ohne Herkunft und Nachziehknopf da.
 */

interface Kopf {
  id: string;
  nummer: number;
  betreff: string;
  kategorie: Kategorie;
  status: VorgangStatus;
  heikel: boolean;
  frist: string | null;
  angelegt_am: string;
  herkunft: string | null;
  einordnung_quelle: string | null;
  einordnung_stichwort: string | null;
  einordnung_fundstelle: string | null;
  kein_entwurf_code: string | null;
  kein_entwurf_grund: string | null;
  ohne_antwort_grund: string | null;
  kontakt_id: string | null;
  kontakt_name: string | null;
  kontakt_firma: string | null;
  kontakt_email: string | null;
  objekt_id: string | null;
  objekt_name: string | null;
  einheit_id: string | null;
  einheit_name: string | null;
}

interface Eintrag extends NachrichtDaten {
  status: string;
  betreff: string;
  agent_notiz: string | null;
  /** Nur WhatsApp (db/048): an welche Nummer der Entwurf geht. */
  an_telefon: string | null;
}

/** Eine Zeile des Entscheidungsprotokolls. */
interface ProtokollZeile {
  ereignis: string;
  details: {
    vorher?: unknown;
    nachher?: unknown;
    wer?: string;
    begruendung?: string | null;
  } | null;
  zeitpunkt: string;
}

/*
  Welche Protokollereignisse in der Akte erscheinen.

  Die Liste ist eine Auswahl und keine Vollstaendigkeit -- geschrieben
  wird mehr, als hier steht. Sie hat aber eine Tuecke: Ein neues Ereignis
  erscheint NICHT von selbst. Es wird geschrieben, ist im Protokoll
  vorhanden, und in der Akte fehlt es trotzdem. Wer eine Zeile vermisst,
  sucht dann an der falschen Stelle -- naemlich beim Schreiben.

  Deshalb stehen hier auch die beiden Ereignisse aus db/031: Dass jemand
  einen Vorgang ohne Antwort geschlossen hat, und dass ein Entwurf auf
  Anweisung neu erzeugt wurde. Beides sind Entscheidungen eines Menschen
  ueber eine Korrespondenz, und beide will man im Streitfall nachlesen.
*/
const PROTOKOLL_EREIGNISSE = [
  "vorgang_status_geaendert",
  "vorgang_kategorie_geaendert",
  "vorgang_heikel_geaendert",
  "vorgang_ohne_antwort_geschlossen",
  "entwurf_neu_erzeugt",
  "entwurf_empfaenger_geaendert",
  "vorgang_zuordnung_geaendert",
  // Briefversand (db/044, db/046): Was ging wann per Post hinaus, wer hat
  // es freigegeben, was hat die Post daraus gemacht.
  "brief_probelauf",
  "brief_versendet",
  "brief_status",
  "brief_abgelegt",
  "brief_verworfen",
];

const EREIGNIS_TEXT: Record<string, string> = {
  vorgang_status_geaendert: "Status",
  vorgang_kategorie_geaendert: "Kategorie",
  vorgang_heikel_geaendert: "Sperre für KI-Entwürfe",
  vorgang_ohne_antwort_geschlossen: "Ohne Antwort geschlossen",
  entwurf_neu_erzeugt: "Entwurf neu erzeugt",
  entwurf_empfaenger_geaendert: "Empfänger des Entwurfs",
  vorgang_zuordnung_geaendert: "Haus und Einheit",
  brief_probelauf: "Brief geprüft (Probelauf, nichts versandt)",
  brief_versendet: "Brief verbindlich versendet",
  brief_status: "Briefstatus",
  brief_abgelegt: "Brief in den Akten abgelegt",
  brief_verworfen: "Brief verworfen",
};

const HERKUNFT_TEXT: Record<string, string> = {
  email: "per E-Mail",
  whatsapp: "per WhatsApp",
  kleinanzeigen: "über Kleinanzeigen",
  wg_gesucht: "über WG-Gesucht",
  telefon: "nach einem Anruf",
  sonstige: "von Hand angelegt",
};

/**
 * Wie ein Vorher/Nachher-Wert im Protokoll lesbar wird.
 *
 * Die Datenbank speichert "behoerde" und true/false. Auf der Seite soll
 * "Behörde" und "gesperrt"/"erlaubt" stehen -- die Protokollzeile wird
 * im Streitfall gelesen, nicht ausgewertet.
 */
function lesbar(wert: unknown): string {
  if (wert === true) return "gesperrt";
  if (wert === false) return "erlaubt";
  if (typeof wert === "string") {
    return (
      STATUS_LABEL[wert as VorgangStatus] ??
      KATEGORIE_LABEL[wert as Kategorie] ??
      wert
    );
  }
  return String(wert ?? "—");
}

export default async function Vorgangsakte({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const sitzung = await angemeldeteSitzung();
  const darfSchreiben = sitzung?.rolle === "verwalter";

  const kopf = await one<Kopf>(
    `SELECT v.id, v.nummer, v.betreff, v.kategorie, v.status, v.heikel,
            v.frist::text, v.angelegt_am, v.herkunft,
            v.einordnung_quelle, v.einordnung_stichwort, v.einordnung_fundstelle,
            v.kein_entwurf_code, v.kein_entwurf_grund, v.ohne_antwort_grund,
            k.id AS kontakt_id, k.anzeigename AS kontakt_name, k.firma AS kontakt_firma,
            (SELECT ke.email FROM kontakt_email ke
              WHERE ke.kontakt_id = k.id
              ORDER BY ke.ist_primaer DESC, ke.email
              LIMIT 1) AS kontakt_email,
            o.id AS objekt_id, o.name AS objekt_name,
            e.id AS einheit_id, e.bezeichnung AS einheit_name
       FROM vorgang v
       LEFT JOIN kontakt k ON k.id = v.kontakt_id
       LEFT JOIN objekt o ON o.id = v.objekt_id
       LEFT JOIN einheit e ON e.id = v.einheit_id
      WHERE v.id = $1`,
    [id],
  );
  if (!kopf) {
    // Liegt er in einem anderen Bereich dieses Kontos, wird der Wechsel
    // angeboten statt "Nichts gefunden" (lib/anderswo.ts).
    const anderswo = await anderswoGefunden("vorgang", id);
    if (anderswo) return <AnderemBereich {...anderswo} />;
    notFound();
  }

  const schriftstuecke = await query<{
    id: string;
    bezeichnung: string | null;
    dateiname: string;
    absender: string | null;
  }>(
    // Nur, was hereinkam. Ein versandter Brief liegt seit db/046 auch als
    // Dokument am Vorgang (quelle 'postausgang') -- er steht unten unter
    // "Per Post", mit Versandstand, und nicht hier mit dem Weg zu den
    // Vorschlägen im Posteingang.
    `SELECT id, bezeichnung, dateiname, absender
       FROM dokument
      WHERE vorgang_id = $1 AND quelle <> 'postausgang'
      ORDER BY angelegt_am`,
    [id],
  );
  const briefeImVorgang = await briefeZumVorgang(id);

  const [eintraege, protokoll, mietverhaeltnis, auswahl] = await Promise.all([
    query<Eintrag>(
      `SELECT id, richtung, status, kanal, an_telefon, von_email, von_name, an_emails,
              betreff, koerper_text, verfasst_von, agent_notiz,
              empfangen_am, gesendet_am, angelegt_am,
              zustellung, zustellung_fehler
         FROM nachricht
        WHERE vorgang_id = $1 AND status <> 'verworfen'
        ORDER BY angelegt_am ASC`,
      [id],
    ),
    query<ProtokollZeile>(
      `SELECT ereignis, details, zeitpunkt::text
         FROM protokoll
        WHERE vorgang_id = $1 AND ereignis = ANY($2::text[])
        ORDER BY zeitpunkt DESC
        LIMIT 50`,
      [id, PROTOKOLL_EREIGNISSE],
    ),
    // Ist der Kontakt Mieter? Dann fuehrt die Akte zu seinem
    // Mietverhaeltnis (01.12.2026) -- dort stehen Miete, Zahlungen und
    // seine anderen Vorgaenge. Das laufende zuerst, sonst das juengste.
    kopf.kontakt_id
      ? one<{
          id: string;
          einheit: string;
          einheit_id: string;
          objekt_id: string;
          objekt: string;
          beginn: string;
          ende: string | null;
          status: string;
        }>(
          `SELECT mv.id, e.bezeichnung AS einheit, e.id AS einheit_id,
                  o.id AS objekt_id, o.name AS objekt,
                  mv.beginn::text, mv.ende::text, mv.status
             FROM mietverhaeltnis mv
             JOIN einheit e ON e.id = mv.einheit_id
             JOIN objekt o ON o.id = e.objekt_id
            WHERE mv.kontakt_id = $1
            ORDER BY (mv.status <> 'beendet' AND (mv.ende IS NULL OR mv.ende >= current_date)) DESC,
                     mv.beginn DESC
            LIMIT 1`,
          [kopf.kontakt_id],
        )
      : Promise.resolve(null),
    // Haus und Einheit zur Auswahl -- nur wer zuordnen darf, braucht sie.
    darfSchreiben
      ? Promise.all([
          query<{ id: string; name: string }>(`SELECT id, name FROM objekt ORDER BY name`),
          query<{ id: string; bezeichnung: string; objekt_id: string }>(
            `SELECT id, bezeichnung, objekt_id FROM einheit ORDER BY bezeichnung`,
          ),
        ]).then(([objekte, einheiten]): ZuordnungAuswahl => ({ objekte, einheiten }))
      : Promise.resolve(null),
  ]);

  // Entwuerfe und Verlauf getrennt: Die Teilung steht in
  // lib/vorgangstatus.ts, weil sie dort pruefbar ist -- sie muss halten,
  // dass keine Nachricht verschwindet und keine doppelt steht.
  const { entwuerfe, verlauf } = teileAkte(eintraege);

  const anhangKarte = await anhaengeZuMehreren(verlauf.map((n) => n.id));
  const anhaengeVon = (nachrichtId: string): AnhangAnzeige[] =>
    (anhangKarte.get(nachrichtId) ?? []).map((a) => ({
      id: a.id,
      dateiname: a.dateiname,
      mime_typ: a.mime_typ,
      richtung: a.richtung,
      groesse_bytes: Number(a.groesse_bytes),
    }));

  const heute = heuteIso();
  const letzte = verlauf.at(-1) ?? null;
  const kontakt = kopf.kontakt_name ?? letzteEingang(verlauf)?.von_name ?? null;
  const nachziehbar = entwurfNachziehbar({
    heikel: kopf.heikel,
    kategorie: kopf.kategorie,
    offene_entwuerfe: entwuerfe.length,
    hat_eingang: verlauf.some((n) => n.richtung === "ein"),
    ohne_antwort_grund: kopf.ohne_antwort_grund,
  });
  const lage = lageDesVorgangs({
    status: kopf.status,
    heikel: kopf.heikel,
    offeneEntwuerfe: entwuerfe.length,
    kontakt,
    letzte: letzte
      ? {
          richtung: letzte.richtung,
          tag: heuteIso(new Date(letzte.gesendet_am ?? letzte.empfangen_am ?? letzte.angelegt_am)),
        }
      : null,
    ohneAntwortGrund: kopf.ohne_antwort_grund,
    keinEntwurfGrund: kopf.kein_entwurf_grund,
    nachziehbar,
    heute,
  });
  const frist =
    kopf.frist && kopf.status !== "erledigt" ? fristAngabe(kopf.frist, heute) : null;

  const herkunftDaten: HerkunftDaten = {
    kategorie: kopf.kategorie,
    heikel: kopf.heikel,
    einordnung_quelle: kopf.einordnung_quelle,
    einordnung_stichwort: kopf.einordnung_stichwort,
    einordnung_fundstelle: kopf.einordnung_fundstelle,
    kein_entwurf_code: kopf.kein_entwurf_code,
    kein_entwurf_grund: kopf.kein_entwurf_grund,
    entwurf_quelle: null,
    entwurf_modell: null,
    entwurf_fassung_nr: null,
    ohne_antwort_grund: kopf.ohne_antwort_grund,
  };

  return (
    <article className="akte">
      <header className="akte-kopf">
        <Link href="/vorgaenge" className="zurueck">
          Vorgänge
        </Link>

        <div className="akte-titel">
          <h1>{kopf.betreff}</h1>
          {darfSchreiben ? (
            <StatusWahl id={kopf.id} status={kopf.status} />
          ) : (
            <span className="schild">{STATUS_LABEL[kopf.status]}</span>
          )}
        </div>

        <p className="akte-meta">
          {kontakt && <span>{kontakt}</span>}
          {kopf.objekt_name && (
            <span>
              {kopf.objekt_name}
              {kopf.einheit_name ? ` · ${kopf.einheit_name}` : ""}
            </span>
          )}
          <span>{KATEGORIE_LABEL[kopf.kategorie]}</span>
          {frist && (
            <span className="marker" data-art={frist.vorbei ? "fehl" : frist.draengt ? "warn" : undefined}>
              {frist.text}
            </span>
          )}
          {kopf.heikel && kopf.status !== "erledigt" && (
            <span className="marker" data-art="heikel">
              Heikel
            </span>
          )}
        </p>

        <p className="lage" data-art={lage.art}>
          <strong>{lage.titel}</strong>
          {lage.text && <span>{lage.text}</span>}
        </p>
      </header>

      <div className="akte-raster">
        <div className="akte-haupt">
          {/*
            DER ENTWURF STEHT OBEN (07.11.2026, weiter gueltig)

            Der Verlauf ist Zusammenhang, der Entwurf ist die Entscheidung.
            Die Entscheidung kommt zuerst; die Chronologie des Verlaufs
            bleibt darunter unangetastet.
          */}
          {entwuerfe.length > 0 && (
            <section className="akte-abschnitt">
              <div className="akte-abschnitt-kopf">
                <h2>Zu entscheiden</h2>
                {entwuerfe.length > 1 && (
                  <span className="zaehler ziffern">{entwuerfe.length}</span>
                )}
              </div>
              {entwuerfe.map((e) => (
                <EntwurfKarte
                  key={e.id}
                  id={e.id}
                  betreff={e.betreff}
                  koerper={e.koerper_text}
                  empfaenger={e.an_emails}
                  whatsapp={e.kanal === "whatsapp" ? e.an_telefon : null}
                  verfasstVon={e.verfasst_von}
                  notiz={e.agent_notiz}
                />
              ))}
            </section>
          )}

          {darfSchreiben && nachziehbar && kopf.status !== "erledigt" && (
            <EntwurfNachziehen id={kopf.id} />
          )}

          {/*
            Schriftstücke aus dem Posteingang (01.12.2026). Ein Brief ist
            keine Nachricht im Verlauf -- sonst schriebe der nächtliche
            Agent eine Antwort an eine Mailadresse, die es nicht gibt.
            Er steht hier, mit dem Weg zu den Vorschlägen.
          */}
          {schriftstuecke.length > 0 && (
            <section className="akte-abschnitt">
              <div className="akte-abschnitt-kopf">
                <h2>Schriftstück</h2>
              </div>
              <ul className="klammer">
                {schriftstuecke.map((d) => (
                  <li key={d.id}>
                    <a href={`/api/dokumente/${d.id}`} target="_blank" rel="noreferrer">
                      {d.bezeichnung || d.dateiname}
                    </a>
                    {d.absender ? ` · ${d.absender}` : ""}
                    {" · "}
                    <Link href="/posteingang">Vorschläge im Posteingang</Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/*
            Briefe, die aus diesem Vorgang per Post hinausgingen (08.12.2026),
            mit Versandstand. Der Brief ist die Antwort -- er gehört in die
            Akte, nicht nur in den Postausgang.
          */}
          {briefeImVorgang.length > 0 && (
            <section className="akte-abschnitt">
              <div className="akte-abschnitt-kopf">
                <h2>Per Post</h2>
                {briefeImVorgang.length > 1 && (
                  <span className="zaehler ziffern">{briefeImVorgang.length}</span>
                )}
              </div>
              <BriefListe briefe={briefeImVorgang} />
            </section>
          )}

          <section className="akte-abschnitt">
            <div className="akte-abschnitt-kopf">
              <h2>Verlauf</h2>
              {verlauf.length > 0 && (
                <span className="zaehler ziffern">
                  {verlauf.length} {verlauf.length === 1 ? "Nachricht" : "Nachrichten"}
                </span>
              )}
            </div>
            {verlauf.length === 0 ? (
              <p className="leer">
                Noch keine Nachricht. Der Vorgang steht, es ist nur nichts
                ein- oder ausgegangen.
              </p>
            ) : (
              <div className="faden">
                {verlauf.map((n, i) => (
                  <Nachricht
                    key={n.id}
                    n={n}
                    // Aufgeklappt: die juengste Nachricht -- und bei
                    // kurzen Verlaeufen alle.
                    offen={i === verlauf.length - 1 || verlauf.length <= 2}
                    anhaenge={anhaengeVon(n.id)}
                  />
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="akte-seite" aria-label="Angaben zum Vorgang">
          <dl className="angaben">
            {kontakt && (
              <div>
                <dt>Kontakt</dt>
                <dd>
                  {kopf.kontakt_email &&
                  kopf.kontakt_email.toLowerCase() === kontakt.trim().toLowerCase() ? (
                    <a className="angabe-wert" href={`mailto:${kopf.kontakt_email}`}>
                      {kontakt}
                    </a>
                  ) : (
                    <span className="angabe-wert">{kontakt}</span>
                  )}
                  {kopf.kontakt_firma && kopf.kontakt_firma !== kontakt && (
                    <span className="angabe-zusatz">{kopf.kontakt_firma}</span>
                  )}
                  {/* Heisst der Kontakt wie seine Adresse (info@…), steht sie
                      nicht zweimal da -- dann ist der Name selbst der Verweis. */}
                  {kopf.kontakt_email &&
                    kopf.kontakt_email.toLowerCase() !== kontakt.trim().toLowerCase() && (
                      <a className="angabe-zusatz" href={`mailto:${kopf.kontakt_email}`}>
                        {kopf.kontakt_email}
                      </a>
                    )}
                </dd>
              </div>
            )}

            {mietverhaeltnis && (
              <div>
                <dt>Mietverhältnis</dt>
                <dd>
                  <Link className="angabe-wert" href={`/mietverhaeltnis/${mietverhaeltnis.id}`}>
                    {mietverhaeltnis.einheit}
                  </Link>
                  <span className="angabe-zusatz">
                    {mietverhaeltnis.ende && mietverhaeltnis.ende < heute
                      ? `beendet ${tag(mietverhaeltnis.ende)}`
                      : `seit ${tag(mietverhaeltnis.beginn)}`}
                  </span>
                </dd>
              </div>
            )}

            <div>
              <dt>Objekt</dt>
              <dd>
                {darfSchreiben && auswahl ? (
                  <ZuordnungWahl
                    id={kopf.id}
                    objekt={kopf.objekt_id ? { id: kopf.objekt_id, name: kopf.objekt_name ?? "" } : null}
                    einheit={kopf.einheit_id ? { id: kopf.einheit_id, name: kopf.einheit_name ?? "" } : null}
                    auswahl={auswahl}
                    vorschlag={
                      !kopf.objekt_id && mietverhaeltnis
                        ? {
                            objekt_id: mietverhaeltnis.objekt_id,
                            einheit_id: mietverhaeltnis.einheit_id,
                            text: `${mietverhaeltnis.objekt} · ${mietverhaeltnis.einheit}`,
                          }
                        : null
                    }
                  />
                ) : kopf.objekt_id ? (
                  <>
                    <Link className="angabe-wert" href={`/objekt/${kopf.objekt_id}`}>
                      {kopf.objekt_name}
                    </Link>
                    {kopf.einheit_id && (
                      <Link className="angabe-zusatz" href={`/einheit/${kopf.einheit_id}`}>
                        {kopf.einheit_name}
                      </Link>
                    )}
                  </>
                ) : (
                  <span className="angabe-leer">Keinem Haus zugeordnet</span>
                )}
              </dd>
            </div>

            <div>
              <dt>Kategorie</dt>
              <dd>
                {darfSchreiben ? (
                  <KategorieWahl id={kopf.id} kategorie={kopf.kategorie} heikel={kopf.heikel} />
                ) : (
                  <span className="angabe-wert">{KATEGORIE_LABEL[kopf.kategorie]}</span>
                )}
              </dd>
            </div>

            {kopf.frist && (
              <div>
                <dt>Frist</dt>
                <dd>
                  <span className="angabe-wert ziffern">{tag(kopf.frist)}</span>
                  {frist && <span className="angabe-zusatz">{frist.rest}</span>}
                </dd>
              </div>
            )}

            <div>
              <dt>KI-Entwürfe</dt>
              <dd>
                {darfSchreiben ? (
                  <SperreWahl id={kopf.id} heikel={kopf.heikel} />
                ) : (
                  <span className="angabe-wert">{kopf.heikel ? "Gesperrt (heikel)" : "Erlaubt"}</span>
                )}
              </dd>
            </div>

            <div>
              <dt>Angelegt</dt>
              <dd>
                <span className="angabe-wert ziffern">{tag(kopf.angelegt_am)}</span>
                <span className="angabe-zusatz">
                  Vorgang {aktenzeichen(kopf.nummer)}
                  {kopf.herkunft && HERKUNFT_TEXT[kopf.herkunft]
                    ? ` · ${HERKUNFT_TEXT[kopf.herkunft]}`
                    : ""}
                </span>
              </dd>
            </div>
          </dl>

          {darfSchreiben && kopf.status !== "erledigt" && (
            <div className="angaben-aktion">
              <OhneAntwort id={kopf.id} offeneEntwuerfe={entwuerfe.length} />
            </div>
          )}

          <details className="angaben-mehr">
            <summary>Warum diese Einordnung?</summary>
            <p>{einordnungSatz(herkunftDaten)}</p>
            {kopf.einordnung_fundstelle && (
              <p className="protokoll">{kopf.einordnung_fundstelle}</p>
            )}
          </details>

          {protokoll.length > 0 && (
            <details className="angaben-mehr">
              <summary>
                <span>
                  Änderungen <span className="ziffern zaehler">{protokoll.length}</span>
                </span>
              </summary>
              <ol className="aenderungen">
                {protokoll.map((z, i) => (
                  <li key={i}>
                    <span className="aenderung-was">
                      {EREIGNIS_TEXT[z.ereignis] ?? z.ereignis}
                      {z.details?.vorher !== undefined || z.details?.nachher !== undefined ? (
                        <>
                          {": "}
                          {lesbar(z.details?.vorher)} → {lesbar(z.details?.nachher)}
                        </>
                      ) : null}
                    </span>
                    <span className="aenderung-wer">
                      {z.details?.wer ?? "unbekannt"} · {zeitpunkt(z.zeitpunkt)}
                    </span>
                    {z.details?.begruendung && (
                      <span className="aenderung-grund">{z.details.begruendung}</span>
                    )}
                  </li>
                ))}
              </ol>
            </details>
          )}

          {!darfSchreiben && (
            <p className="hinweis">
              Dieser Zugang darf die Akte lesen. Status, Kategorie und die
              Sperre ändert die Verwaltung.
            </p>
          )}
        </aside>
      </div>
    </article>
  );
}

/** Die juengste eingegangene Nachricht -- fuer den Namen, wenn kein Kontakt da ist. */
function letzteEingang<T extends { richtung: string }>(liste: T[]): T | null {
  for (let i = liste.length - 1; i >= 0; i--) {
    if (liste[i].richtung === "ein") return liste[i];
  }
  return null;
}
