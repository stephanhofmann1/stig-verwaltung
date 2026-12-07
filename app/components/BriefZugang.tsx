"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * LetterXpress-Zugang und Absenderanschrift.
 *
 * Der API-Schlüssel wird nie wieder angezeigt. Bleibt das Feld leer, gilt
 * der gespeicherte weiter -- so lässt sich der Modus umstellen, ohne den
 * Schlüssel noch einmal hervorzuholen.
 *
 * "Live" ist ein eigener, bewusster Schritt: Erst damit kostet ein Klick
 * auf "Verbindlich versenden" Geld.
 */
export function BriefZugang({
  zugang,
  absender,
  darf,
}: {
  zugang: { benutzer: string; modus: "test" | "live"; geaendert: string } | null;
  absender: string;
  darf: boolean;
}) {
  const router = useRouter();
  const [benutzer, setBenutzer] = useState(zugang?.benutzer ?? "");
  const [schluessel, setSchluessel] = useState("");
  const [modus, setModus] = useState<"test" | "live">(zugang?.modus ?? "test");
  const [anschrift, setAnschrift] = useState(absender);
  const [meldung, setMeldung] = useState<{ art: "ok" | "fehler"; text: string } | null>(null);
  const [laeuft, setLaeuft] = useState(false);

  async function speichern() {
    setLaeuft(true);
    setMeldung(null);
    try {
      const r = await fetch("/api/briefe/zugang", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ benutzer, schluessel, modus, postanschrift: anschrift }),
      });
      const d = (await r.json()) as { fehler?: string };
      if (!r.ok) {
        setMeldung({ art: "fehler", text: d.fehler ?? "Speichern fehlgeschlagen." });
        return;
      }
      setSchluessel("");
      setMeldung({ art: "ok", text: "Gespeichert." });
      router.refresh();
    } finally {
      setLaeuft(false);
    }
  }

  async function guthaben() {
    setLaeuft(true);
    setMeldung(null);
    try {
      const r = await fetch("/api/briefe/zugang");
      const d = (await r.json()) as { fehler?: string; guthaben?: number; waehrung?: string };
      if (!r.ok) {
        setMeldung({ art: "fehler", text: d.fehler ?? "Abfrage fehlgeschlagen." });
        return;
      }
      setMeldung({
        art: "ok",
        text: `Guthaben bei LetterXpress: ${new Intl.NumberFormat("de-DE", {
          style: "currency",
          currency: d.waehrung ?? "EUR",
        }).format(d.guthaben ?? 0)}`,
      });
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <section className="karte">
      <h2>Zugang</h2>
      {zugang ? (
        <p className="hinweis">
          LetterXpress-Benutzer <strong>{zugang.benutzer}</strong>, Modus{" "}
          <strong>{zugang.modus === "live" ? "Live – Briefe gehen wirklich hinaus" : "Test – es wird nichts gedruckt"}</strong>
          {zugang.geaendert && <> · geändert {zugang.geaendert}</>}
        </p>
      ) : (
        <p className="hinweis">
          Noch kein Zugang. Den API-Schlüssel erzeugt man im LetterXpress-Kundenbereich
          unter Mein Konto → Zugangsdaten → LXP API.
        </p>
      )}

      {darf && (
        <div style={{ maxWidth: "32rem" }}>
          <label>
            Benutzername
            <input className="feld" value={benutzer} onChange={(e) => setBenutzer(e.target.value)} autoComplete="off" />
          </label>
          <label>
            API-Schlüssel {zugang && <span className="hinweis">(leer lassen = unverändert)</span>}
            <input className="feld"
              type="password"
              value={schluessel}
              onChange={(e) => setSchluessel(e.target.value)}
              autoComplete="new-password"
            />
          </label>
          <label>
            Modus
            <select className="feld" value={modus} onChange={(e) => setModus(e.target.value as "test" | "live")}>
              <option value="test">Test – nur Postkorb, nichts wird gedruckt</option>
              <option value="live">Live – Briefe gehen wirklich hinaus</option>
            </select>
          </label>
          <label>
            Absender (Name, Straße, PLZ Ort – eine Angabe je Zeile)
            <textarea className="feld" rows={3} value={anschrift} onChange={(e) => setAnschrift(e.target.value)} />
          </label>
          <div className="knopfreihe">
            <button onClick={speichern} disabled={laeuft}>
              Speichern
            </button>
            {zugang && (
              <button data-art="still" onClick={guthaben} disabled={laeuft}>
                Guthaben abfragen
              </button>
            )}
            {meldung && (
              <span className="rueckmeldung" data-art={meldung.art === "fehler" ? "fehler" : "gut"}>
                {meldung.text}
              </span>
            )}
          </div>
        </div>
      )}
    </section>
  );
}
