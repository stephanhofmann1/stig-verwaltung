"use client";

import { useState } from "react";

/**
 * Die Systemeinstellungen (lib/einstellungen.ts) im Browser.
 *
 * Geheime Werte kommen nie zurück: Das Feld ist leer und sagt nur, ob
 * etwas hinterlegt ist. Wer es füllt und speichert, ersetzt den Wert.
 */

interface Eintrag {
  schluessel: string;
  gruppe: string;
  label: string;
  art: "text" | "email" | "emails" | "zahl" | "geheim";
  beschreibung: string;
  quelle: "verwaltung" | "server" | "vorgabe" | "leer";
  wert: string | null;
  gesetzt: boolean;
  geaendert_von: string | null;
  geaendert_am: string | null;
}

const QUELLE: Record<Eintrag["quelle"], { text: string; art?: string }> = {
  verwaltung: { text: "hier gesetzt", art: "gut" },
  server: { text: "aus der Server-Datei" },
  vorgabe: { text: "Vorgabe" },
  leer: { text: "nicht gesetzt", art: "warn" },
};

export function Einstellungen({ anfang, schluesselDa }: { anfang: Eintrag[]; schluesselDa: boolean }) {
  const [eintraege, setEintraege] = useState(anfang);
  const gruppen = [...new Set(eintraege.map((e) => e.gruppe))];

  return (
    <div className="einstellungen">
      {!schluesselDa && (
        <div className="meldung" data-art="warnung">
          <strong>Passwörter können noch nicht gespeichert werden</strong>
          Auf dem Server fehlt der Hauptschlüssel (FINTS_SCHLUESSEL). Alles andere lässt sich schon hier ändern.
        </div>
      )}
      {gruppen.map((g) => (
        <section key={g} className="abschnitt">
          <h2>{g}</h2>
          <div className="register">
            {eintraege
              .filter((e) => e.gruppe === g)
              .map((e) => (
                <Zeile key={e.schluessel} e={e} neu={(liste) => setEintraege(liste)} />
              ))}
          </div>
        </section>
      ))}
    </div>
  );
}

function Zeile({ e, neu }: { e: Eintrag; neu: (liste: Eintrag[]) => void }) {
  const geheim = e.art === "geheim";
  const [wert, setWert] = useState(geheim ? "" : (e.wert ?? ""));
  const [laeuft, setLaeuft] = useState(false);
  const [rueck, setRueck] = useState<{ art: "gut" | "fehler"; text: string } | null>(null);

  async function sende(w: string | null) {
    setLaeuft(true);
    setRueck(null);
    const r = await fetch("/api/einstellungen", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ schluessel: e.schluessel, wert: w }),
    });
    const d = await r.json().catch(() => null);
    setLaeuft(false);
    if (!r.ok || !d?.ok) {
      setRueck({ art: "fehler", text: d?.fehler ?? `Fehler ${r.status}` });
      return;
    }
    neu(d.eintraege);
    if (geheim) setWert("");
    setRueck({ art: "gut", text: w === null ? "Entfernt -- es gilt wieder der Wert vom Server." : "Gespeichert, gilt sofort." });
  }

  const q = QUELLE[e.quelle];
  const unveraendert = !geheim && wert === (e.wert ?? "");
  return (
    <div className="posten ohne-nummer einstellung" data-still="ja">
      <span className="betreff">
        <strong>{e.label}</strong>
        <span className="unterzeile">{e.beschreibung}</span>
        <span className="einstellung-feld">
          <input
            className="feld"
            type={geheim ? "password" : e.art === "zahl" ? "text" : "text"}
            inputMode={e.art === "zahl" ? "numeric" : undefined}
            autoComplete={geheim ? "new-password" : "off"}
            value={wert}
            placeholder={geheim ? (e.gesetzt ? "•••••••• (hinterlegt -- zum Ersetzen neu eingeben)" : "nicht hinterlegt") : ""}
            onChange={(ev) => setWert(ev.target.value)}
          />
          <button type="button" disabled={laeuft || !wert.trim() || unveraendert} onClick={() => sende(wert)}>
            Speichern
          </button>
          {e.quelle === "verwaltung" && (
            <button type="button" data-art="still" disabled={laeuft} onClick={() => sende(null)}>
              Entfernen
            </button>
          )}
        </span>
        {rueck && (
          <span className="rueckmeldung" data-art={rueck.art}>
            {rueck.text}
          </span>
        )}
      </span>
      <span className="zeit">
        <span className="marker" data-art={q.art}>{q.text}</span>
      </span>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Selbstständigkeit des Posteingangs
// ---------------------------------------------------------------------------

interface ArtStand {
  art: string;
  stufe: "fragen" | "selbst";
  serie: number;
  vorschlagen: boolean;
  selbstLetzte30: number;
}

const ART_TEXT: Record<string, { titel: string; was: string }> = {
  ablegen: { titel: "Ablegen", was: "Den Brief in den vorgeschlagenen Ordner legen." },
  frist: { titel: "Fristen", was: "Eine Frist eintragen; sie erscheint im Lagebericht." },
  antwort: { titel: "Antworten entwerfen", was: "Einen Antwortentwurf anlegen. Gesendet wird weiter nur nach Freigabe." },
  beleg: { titel: "Rechnungen", was: "Eine Rechnung in die Belege legen. Bezahlt wird nichts." },
  weiterleiten: { titel: "Weiterleiten", was: "Einen Weiterleitungsentwurf anlegen. Gesendet wird weiter nur nach Freigabe." },
  erledigen: { titel: "Erledigen", was: "Reine Information oder Werbung als erledigt vermerken." },
};

export function Selbststaendigkeit({
  anfang,
  darfSchreiben,
}: {
  anfang: { notaus: boolean; arten: ArtStand[] };
  darfSchreiben: boolean;
}) {
  const [stand, setStand] = useState(anfang);
  const [fehler, setFehler] = useState("");

  async function sende(body: Record<string, unknown>) {
    setFehler("");
    const r = await fetch("/api/autonomie", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
    const d = await r.json().catch(() => null);
    if (!r.ok || !d?.ok) {
      setFehler(d?.fehler ?? `Fehler ${r.status}`);
      return;
    }
    setStand({ notaus: d.notaus, arten: d.arten });
  }

  return (
    <div>
      <div className="knopfreihe">
        {stand.notaus ? (
          <span className="marker" data-art="fehl">Notaus an: nichts läuft selbsttätig</span>
        ) : (
          <span className="marker" data-art="gut">Automatik bereit</span>
        )}
        {darfSchreiben && (
          <button
            type="button"
            data-art={stand.notaus ? undefined : "gefahr"}
            onClick={() => sende({ notaus: !stand.notaus })}
          >
            {stand.notaus ? "Notaus aufheben" : "Notaus: alles anhalten"}
          </button>
        )}
        {fehler && <span className="rueckmeldung" data-art="fehler">{fehler}</span>}
      </div>
      <p className="hinweis">
        Heikle Briefe (Behörde, Gericht, Mahnung, Kündigung) laufen nie selbsttätig. Nach außen geht nie etwas ohne
        Freigabe, und es wird nie Geld bewegt.
      </p>
      <table>
        <thead>
          <tr>
            <th>Schritt</th>
            <th>Einstellung</th>
            <th className="betrag">Ja in Folge</th>
            <th className="betrag">Selbsttätig (30 Tage)</th>
          </tr>
        </thead>
        <tbody>
          {stand.arten.map((a) => (
            <tr key={a.art}>
              <td>
                <strong>{ART_TEXT[a.art]?.titel ?? a.art}</strong>
                <div className="hinweis">{ART_TEXT[a.art]?.was}</div>
                {a.vorschlagen && <div className="hinweis">Bereit: {a.serie} Mal unverändert angenommen.</div>}
              </td>
              <td>
                <div className="segmente" role="radiogroup" aria-label={ART_TEXT[a.art]?.titel}>
                  {(["fragen", "selbst"] as const).map((s) => (
                    <button
                      key={s}
                      type="button"
                      role="radio"
                      aria-checked={a.stufe === s}
                      data-aktiv={a.stufe === s ? "ja" : undefined}
                      disabled={!darfSchreiben}
                      onClick={() => a.stufe !== s && sende({ art: a.art, stufe: s })}
                    >
                      {s === "fragen" ? "Fragen" : "Selbst"}
                    </button>
                  ))}
                </div>
              </td>
              <td className="betrag">{a.serie}</td>
              <td className="betrag">{a.selbstLetzte30}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
