"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { TEXTE, type Sprache } from "@/lib/mietertexte";

export function MieterMeldung({ sprache }: { sprache: Sprache }) {
  const t = TEXTE[sprache];
  const router = useRouter();
  const [betreff, setBetreff] = useState("");
  const [text, setText] = useState("");
  const [stand, setStand] = useState<"bereit" | "laeuft" | "fertig">("bereit");
  const [fehler, setFehler] = useState("");

  async function absenden(e: React.FormEvent) {
    e.preventDefault();
    setStand("laeuft");
    setFehler("");
    const r = await fetch("/api/mieter/meldung", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ betreff, text }),
    }).catch(() => null);
    const d = ((await r?.json().catch(() => null)) ?? {}) as { ok?: boolean };
    if (d.ok) {
      setStand("fertig");
      // Damit die Meldung gleich unten in der Liste steht.
      router.refresh();
    } else {
      setFehler(t.nichtGeklappt);
      setStand("bereit");
    }
  }

  if (stand === "fertig") {
    return (
      <p role="status">{t.angekommen}</p>
    );
  }

  return (
    <form onSubmit={absenden}>
      {/* Das Feld steht im label, nicht daneben: so traegt das label den
          Abstand zur naechsten Gruppe, und beides gehoert auch fuer einen
          Screenreader zusammen. Breite und Rand kommen aus .feld. */}
      <label htmlFor="betreff">
        {t.worum}
        <input
          id="betreff"
          className="feld"
          value={betreff}
          onChange={(e) => setBetreff(e.target.value)}
          placeholder={t.worumBeispiel}
        />
      </label>
      <label htmlFor="text">
        {t.beschreibung}
        <textarea
          id="text"
          className="feld"
          required
          rows={5}
          value={text}
          onChange={(e) => setText(e.target.value)}
        />
      </label>
      {fehler && (
        <p className="rueckmeldung" data-art="fehler">
          {fehler}
        </p>
      )}
      <button type="submit" disabled={stand === "laeuft"}>
        {stand === "laeuft" ? t.sendet : t.senden}
      </button>
    </form>
  );
}
