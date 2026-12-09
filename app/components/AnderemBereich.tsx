"use client";

import Link from "next/link";
import { useState } from "react";

/**
 * Statt "Nichts gefunden": Der Eintrag liegt in einem anderen Bereich.
 *
 * Wann das kommt, steht in lib/anderswo.ts. Gewechselt wird erst auf
 * Klick -- ein Wechsel gilt für alle offenen Fenster, und das soll man
 * wissen, bevor es passiert. Danach lädt die Seite dieselbe Adresse neu,
 * nicht das Cockpit: Man wollte ja genau hierhin.
 */
export function AnderemBereich({
  mandant,
  name,
  aktuell,
}: {
  mandant: string;
  name: string;
  aktuell: string | null;
}) {
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function wechsle() {
    setLaeuft(true);
    setFehler(null);
    try {
      const r = await fetch("/api/mandant/wechseln", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mandant }),
      });
      if (!r.ok) {
        const d = (await r.json().catch(() => ({}))) as { fehler?: string };
        setFehler(d.fehler ?? "Der Wechsel hat nicht geklappt.");
        setLaeuft(false);
        return;
      }
      window.location.reload();
    } catch {
      setFehler("Der Wechsel hat nicht geklappt.");
      setLaeuft(false);
    }
  }

  return (
    <>
      <div className="titelzeile">
        <h1>In einem anderen Bereich</h1>
      </div>

      <div className="leer">
        <strong>Dieser Eintrag liegt im Bereich „{name}“</strong>
        {aktuell
          ? `Gewählt ist gerade „${aktuell}“ – vielleicht wurde der Bereich in einem anderen Fenster umgestellt.`
          : "Gewählt ist gerade ein anderer Bereich."}
        <div className="knopfreihe">
          <button type="button" onClick={() => void wechsle()} disabled={laeuft}>
            {laeuft ? "wechselt …" : `Zu „${name}“ wechseln`}
          </button>
          <Link href="/cockpit" className="verweis">
            Zurück zum Cockpit
          </Link>
        </div>
        {fehler && (
          <span className="rueckmeldung" data-art="fehler">
            {fehler}
          </span>
        )}
      </div>
    </>
  );
}
