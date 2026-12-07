"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

/**
 * Probelauf, verbindlicher Versand, Verwerfen.
 *
 * "Verbindlich versenden" fragt noch einmal nach: Der Brief kostet Geld
 * und lässt sich nicht zurückholen. Ob er überhaupt darf (Probelauf da,
 * Zugang auf Live), entscheidet der Server -- der Knopf ist nur
 * ausgegraut, damit man den Grund nicht erst nach dem Klick erfährt.
 */
export function BriefAktionen({
  id,
  status,
  geprobt,
  darf,
}: {
  id: string;
  status: string;
  geprobt: boolean;
  darf: boolean;
}) {
  const router = useRouter();
  const [laeuft, setLaeuft] = useState(false);
  const [, start] = useTransition();
  const [meldung, setMeldung] = useState<{ art: "ok" | "fehler"; text: string } | null>(null);

  if (!darf || status !== "entwurf") return null;

  async function aktion(name: "probelauf" | "versenden" | "verwerfen") {
    if (
      name === "versenden" &&
      !window.confirm("Diesen Brief jetzt verbindlich und kostenpflichtig versenden?")
    ) {
      return;
    }
    setLaeuft(true);
    setMeldung(null);
    try {
      const r = await fetch(`/api/briefe/${id}`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ aktion: name }),
      });
      const d = (await r.json()) as { fehler?: string };
      if (!r.ok) {
        setMeldung({ art: "fehler", text: d.fehler ?? "Fehlgeschlagen." });
        start(() => router.refresh());
        return;
      }
      setMeldung({ art: "ok", text: name === "versenden" ? "Übermittelt." : name === "probelauf" ? "Probelauf ok." : "Verworfen." });
      start(() => router.refresh());
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <div className="knopfreihe">
      <button data-art="still" onClick={() => aktion("probelauf")} disabled={laeuft}>
        Probelauf
      </button>
      <button
        onClick={() => aktion("versenden")}
        disabled={laeuft || !geprobt}
        title={geprobt ? undefined : "Erst einen Probelauf machen."}
      >
        Verbindlich versenden
      </button>
      <button data-art="still" onClick={() => aktion("verwerfen")} disabled={laeuft}>
        Verwerfen
      </button>
      {meldung && (
        <span className="rueckmeldung" data-art={meldung.art === "fehler" ? "fehler" : "gut"}>
          {meldung.text}
        </span>
      )}
    </div>
  );
}
