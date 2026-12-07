import { angemeldeteSitzung } from "@/lib/anmeldung";
import Link from "next/link";
import {
  BRIEF_STATUS_TEXT,
  briefe,
  nachtragenInAkten,
  ORDNER_POSTAUSGANG,
  postanschrift,
  zugangAnzeige,
  type BriefZeile,
} from "@/lib/briefe";
import { schluesselVorhanden } from "@/lib/fints/geheimnis";
import { BriefZugang } from "@/components/BriefZugang";
import { BriefHochladen } from "@/components/BriefHochladen";
import { BriefAktionen } from "@/components/BriefAktionen";
import { PostReiter } from "@/components/PostReiter";

export const dynamic = "force-dynamic";

/**
 * Briefversand: was als Brief hinausgeht, und mit welchem Nachweis.
 *
 * Die Seite zeigt jeden Brief mit seinem Stand -- vom Entwurf über den
 * Probelauf bis zur Sendungsnummer und dem Zustellvermerk der Post. Bei
 * einer Nebenkostenabrechnung oder Mahnung ist dieser Vermerk der
 * Nachweis des Zugangs; deshalb steht er hier und nicht nur im
 * LetterXpress-Konto.
 */

const STATUS_TEXT = BRIEF_STATUS_TEXT;

const ART_TEXT: Record<string, string> = {
  nebenkostenabrechnung: "Nebenkostenabrechnung",
  zahlungserinnerung: "Zahlungserinnerung",
  mahnung: "Mahnung",
  sonstiges: "Brief",
};

const EINSCHREIBEN_TEXT: Record<string, string> = {
  einwurf: "Einwurf-Einschreiben",
  uebergabe: "Übergabe-Einschreiben",
  kein: "ohne Einschreiben",
};

const zeit = (iso: string | null) =>
  iso
    ? new Intl.DateTimeFormat("de-DE", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Europe/Berlin",
      }).format(new Date(iso))
    : "";

const euro = (w: string | null) =>
  w === null ? "" : new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(Number(w));

function Zeile({ b, darf }: { b: BriefZeile; darf: boolean }) {
  return (
    <tr>
      <td>
        <strong>{b.betreff}</strong>
        <div className="hinweis">
          {ART_TEXT[b.art] ?? b.art} · {EINSCHREIBEN_TEXT[b.einschreiben]} · {b.seiten}{" "}
          {b.seiten === 1 ? "Seite" : "Seiten"} · {b.farbe ? "Farbe" : "s/w"}
        </div>
        <div className="hinweis" style={{ whiteSpace: "pre-line" }}>
          {b.empfaenger}
        </div>
        <div className="hinweis">
          <a href={`/api/briefe/${b.id}`} target="_blank" rel="noreferrer">
            PDF ansehen
          </a>
          {b.mietverhaeltnis_id && (
            <>
              {" · "}
              <Link href={`/mietverhaeltnis/${b.mietverhaeltnis_id}`}>
                Mieter: {b.mieter ?? "Mietverhältnis"}
              </Link>
            </>
          )}
          {b.vorgang_id && (
            <>
              {" · "}
              <Link href={`/vorgang/${b.vorgang_id}`}>Vorgang</Link>
            </>
          )}
          {b.dokument_id && (
            <>
              {" · "}
              <Link
                href={`/akten?bereich=${b.objekt_id ?? "allgemein"}&ordner=${encodeURIComponent(
                  b.akten_ordner ?? ORDNER_POSTAUSGANG,
                )}`}
              >
                In den Akten
              </Link>
            </>
          )}
        </div>
      </td>
      <td>
        <strong>{STATUS_TEXT[b.status] ?? b.status}</strong>
        {b.modus === "test" && <div className="hinweis">nur Testmodus</div>}
        {b.probe_am && b.status === "entwurf" && (
          <div className="hinweis">
            Probelauf {zeit(b.probe_am)}
            {b.probe_kosten !== null && <> · {euro(b.probe_kosten)} netto</>}
            {b.probe_anschrift && (
              <>
                <br />
                erkannt: {b.probe_anschrift.replace(/\n/g, ", ")}
              </>
            )}
          </div>
        )}
        {b.uebermittelt_am && (
          <div className="hinweis">
            übermittelt {zeit(b.uebermittelt_am)} von {b.freigegeben_von}
            {b.kosten !== null && <> · {euro(b.kosten)} netto</>}
          </div>
        )}
        {b.sendungsnummer && <div className="hinweis">Sendungsnummer {b.sendungsnummer}</div>}
        {b.zustellstatus && <div className="hinweis">{b.zustellstatus}</div>}
        {b.fehler && (
          <div className="rueckmeldung" data-art="fehler">
            {b.fehler}
          </div>
        )}
      </td>
      <td>
        <BriefAktionen
          id={b.id}
          status={b.status}
          geprobt={b.probe_job_id !== null}
          darf={darf}
        />
      </td>
    </tr>
  );
}

export default async function BriefePage() {
  const sitzung = await angemeldeteSitzung();
  const darf = sitzung?.rolle === "verwalter";
  if (darf) {
    // Versandte Briefe ohne Akte nachtragen (lib/briefe.ts). Hat nichts zu
    // tun, kostet es eine Abfrage; scheitert es, trägt der Zeitplaner nach.
    try {
      await nachtragenInAkten();
    } catch {
      /* siehe aktualisiereSendungen */
    }
  }
  const [liste, zugang, absender] = await Promise.all([briefe(), zugangAnzeige(), postanschrift()]);
  const schluessel = schluesselVorhanden();

  const offen = liste.filter((b) => b.status === "entwurf").length;

  return (
    <main>
      <PostReiter aktiv="ausgang" />
      <div className="titelzeile">
        <h1>Postausgang</h1>
        <span className="zaehler">
          {offen === 0 ? "nichts offen" : `${offen} ${offen === 1 ? "Entwurf" : "Entwürfe"}`}
        </span>
      </div>

      <p className="hinweis">
        Briefe gehen über LetterXpress als echter Brief hinaus, auf Wunsch als
        Einwurf-Einschreiben. Jeder Brief braucht erst einen Probelauf: Er
        zeigt, welche Anschrift im Fenster gelesen wird und was er kostet, und
        druckt nichts. Verschickt wird erst mit „Verbindlich versenden“.
        Sendungsnummer und Zustellung trägt der Zeitplaner zweimal täglich nach.
        Jeder versandte Brief liegt danach in den Akten unter „Korrespondenz ›
        Postausgang“ und, wenn er an einen Mieter ging, auf der Seite seines
        Mietverhältnisses.
      </p>

      {!schluessel && (
        <div className="meldung" data-art="warnung">
          <strong>Noch nicht einsatzbereit</strong>
          Es fehlt der Schlüssel, mit dem Zugangsdaten verschlüsselt werden.
          Den trägt ein, wer die Anwendung technisch betreut.
        </div>
      )}

      <h2>Briefe</h2>
      {liste.length === 0 ? (
        <div className="leer">
          <strong>Noch keine Briefe</strong>
          Eine PDF hochladen oder im Mahnwesen bei einem Entwurf „Als Brief“ wählen.
        </div>
      ) : (
        <table className="liste">
          <tbody>
            {liste.map((b) => (
              <Zeile key={b.id} b={b} darf={darf} />
            ))}
          </tbody>
        </table>
      )}

      {darf && <BriefHochladen />}

      <BriefZugang
        zugang={zugang ? { benutzer: zugang.benutzer, modus: zugang.modus, geaendert: zeit(zugang.geaendert_am) } : null}
        absender={absender.join("\n")}
        darf={darf && schluessel}
      />
    </main>
  );
}
