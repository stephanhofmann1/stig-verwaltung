"use client";

import { useState } from "react";
import { TEXTE, type Sprache } from "@/lib/mietertexte";

export function MieterAnmeldung({ sprache }: { sprache: Sprache }) {
  const t = TEXTE[sprache];
  const [email, setEmail] = useState("");
  const [stand, setStand] = useState<"bereit" | "laeuft" | "fertig">("bereit");
  const [fehler, setFehler] = useState(false);

  async function absenden(e: React.FormEvent) {
    e.preventDefault();
    setStand("laeuft");
    setFehler(false);
    const r = await fetch("/api/mieter/anmelden", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ email }),
    }).catch(() => null);
    setFehler(!r?.ok);
    setStand(r?.ok ? "fertig" : "bereit");
  }

  if (stand === "fertig") return <p role="status">{t.linkUnterwegs}</p>;

  return (
    <form onSubmit={absenden}>
      <label htmlFor="email">
        {t.email}
        <input
          id="email"
          className="feld"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </label>
      {fehler && <p className="rueckmeldung" data-art="fehler">{t.nichtGeklappt}</p>}
      <div className="knopfreihe">
        <button type="submit" disabled={stand === "laeuft"}>
          {stand === "laeuft" ? t.moment : t.linkAnfordern}
        </button>
      </div>
    </form>
  );
}
