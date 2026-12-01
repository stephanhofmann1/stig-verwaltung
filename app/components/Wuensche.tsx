"use client";

import { useState } from "react";

/**
 * Wünsche an die Weiterentwicklung (lib/wuensche.ts).
 *
 * Aufschreiben, einreichen -- die KI baut bei GitHub einen Vorschlag.
 * Ist die Prüfung grün, steht hier „Übernehmen“. Gefällt es nicht:
 * „Nachbessern“ mit einem Satz, was anders werden soll.
 */

interface Wunsch {
  id: string;
  titel: string;
  beschreibung: string;
  status: "eingereicht" | "in_arbeit" | "zur_pruefung" | "uebernommen" | "verworfen" | "fehler";
  issue_nummer: number | null;
  pr_nummer: number | null;
  pr_url: string | null;
  hinweis: string | null;
  angelegt_von: string;
  angelegt_am: string;
}

const STATUS: Record<Wunsch["status"], { text: string; art?: string }> = {
  eingereicht: { text: "Eingereicht" },
  in_arbeit: { text: "KI arbeitet", art: "info" },
  zur_pruefung: { text: "Bereit zum Übernehmen", art: "warn" },
  uebernommen: { text: "Übernommen", art: "gut" },
  verworfen: { text: "Verworfen" },
  fehler: { text: "Fehler", art: "fehl" },
};

export function Wuensche({ anfang, zugang }: { anfang: Wunsch[]; zugang: boolean }) {
  const [liste, setListe] = useState(anfang);
  const [titel, setTitel] = useState("");
  const [text, setText] = useState("");
  const [laeuft, setLaeuft] = useState(false);
  const [rueck, setRueck] = useState<{ art: "gut" | "fehler"; text: string } | null>(null);

  async function einreichen(e: React.FormEvent) {
    e.preventDefault();
    setLaeuft(true);
    setRueck(null);
    const r = await fetch("/api/wuensche", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ titel, beschreibung: text }),
    });
    const d = await r.json().catch(() => null);
    setLaeuft(false);
    if (d?.wuensche) setListe(d.wuensche);
    if (!r.ok || !d?.ok) {
      setRueck({ art: "fehler", text: d?.fehler ?? `Fehler ${r.status}` });
      return;
    }
    setTitel("");
    setText("");
    setRueck({ art: "gut", text: "Eingereicht. Die KI arbeitet daran -- je nach Umfang 5 bis 30 Minuten." });
  }

  return (
    <>
      {!zugang && (
        <div className="meldung" data-art="warnung">
          <strong>Noch nicht eingerichtet</strong>
          Unter Einstellungen fehlt der GitHub-Zugang. Außerdem braucht das Repository einmalig die Geheimnisse
          ANTHROPIC_API_KEY und KI_GITHUB_TOKEN (siehe .github/workflows/ki-wunsch.yml).
        </div>
      )}
      <form className="karte" onSubmit={einreichen}>
        <label>
          Was soll die Software können?
          <input className="feld" value={titel} maxLength={140} onChange={(e) => setTitel(e.target.value)} placeholder="Kurz, z. B. „Zählerstände je Einheit erfassen“" />
        </label>
        <label>
          Genauer
          <textarea
            className="feld"
            rows={6}
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder="Wo, für wen, was soll passieren, was auf keinen Fall."
          />
        </label>
        <div className="knopfreihe">
          <button type="submit" disabled={laeuft || !zugang || titel.trim().length < 3 || text.trim().length < 10}>
            {laeuft ? "Wird eingereicht …" : "An die KI übergeben"}
          </button>
          {rueck && <span className="rueckmeldung" data-art={rueck.art}>{rueck.text}</span>}
        </div>
      </form>

      <div className="register abschnitt">
        {liste.length === 0 && (
          <div className="leer">
            <strong>Noch keine Wünsche</strong>
            Was hier eingereicht wird, baut die KI als Vorschlag. Live geht es erst mit deinem Klick.
          </div>
        )}
        {liste.map((w) => (
          <WunschZeile key={w.id} w={w} neu={setListe} />
        ))}
      </div>
    </>
  );
}

function WunschZeile({ w, neu }: { w: Wunsch; neu: (l: Wunsch[]) => void }) {
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState("");
  const [nachbessern, setNachbessern] = useState(false);
  const [text, setText] = useState("");
  const [sicher, setSicher] = useState(false);

  async function aktion(a: string, extra: Record<string, string> = {}) {
    setLaeuft(true);
    setFehler("");
    const r = await fetch(`/api/wuensche/${w.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ aktion: a, ...extra }),
    });
    const d = await r.json().catch(() => null);
    setLaeuft(false);
    if (d?.wuensche) neu(d.wuensche);
    if (!r.ok || !d?.ok) setFehler(d?.fehler ?? `Fehler ${r.status}`);
    else {
      setNachbessern(false);
      setText("");
    }
  }

  const s = STATUS[w.status];
  const offen = w.status === "in_arbeit" || w.status === "zur_pruefung" || w.status === "eingereicht";
  return (
    <div className="posten" data-still="ja">
      <span className="nummer">
        <span className="marker" data-art={s.art}>{s.text}</span>
      </span>
      <span className="betreff">
        <strong>{w.titel}</strong>
        <span className="unterzeile">
          {w.beschreibung.slice(0, 200)}
          {w.beschreibung.length > 200 ? " …" : ""}
        </span>
        {w.hinweis && <span className="unterzeile">{w.hinweis}</span>}
        <span className="knopfreihe">
          {w.pr_url && (
            <a className="verweis" href={w.pr_url} target="_blank" rel="noreferrer">
              Änderung ansehen
            </a>
          )}
          {offen && (
            <button type="button" data-art="still" disabled={laeuft} onClick={() => aktion("aktualisieren")}>
              Stand holen
            </button>
          )}
          {w.status === "zur_pruefung" && (
            <button type="button" disabled={laeuft} onClick={() => aktion("uebernehmen")}>
              Übernehmen
            </button>
          )}
          {offen && w.issue_nummer && !nachbessern && (
            <button type="button" data-art="still" disabled={laeuft} onClick={() => setNachbessern(true)}>
              Nachbessern
            </button>
          )}
          {offen &&
            (sicher ? (
              <button type="button" data-art="gefahr" disabled={laeuft} onClick={() => aktion("verwerfen")}>
                Wirklich verwerfen
              </button>
            ) : (
              <button type="button" data-art="still" disabled={laeuft} onClick={() => setSicher(true)}>
                Verwerfen …
              </button>
            ))}
          {fehler && <span className="rueckmeldung" data-art="fehler">{fehler}</span>}
        </span>
        {nachbessern && (
          <span className="knopfreihe">
            <input className="feld" value={text} onChange={(e) => setText(e.target.value)} placeholder="Was soll anders werden?" />
            <button type="button" disabled={laeuft || text.trim().length < 5} onClick={() => aktion("nachbessern", { text })}>
              Senden
            </button>
          </span>
        )}
      </span>
      <span className="zeit">{new Date(w.angelegt_am).toLocaleDateString("de-DE")}</span>
    </div>
  );
}
