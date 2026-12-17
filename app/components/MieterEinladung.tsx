"use client";

import { useState } from "react";
import { TEXTE, type Sprache, type Texte } from "@/lib/mietertexte";

/** Adresse eintragen, danach der Hinweis auf das Postfach. */
export function MieterEinladung({ code, sprache }: { code: string; sprache: Sprache }) {
  const t = TEXTE[sprache];
  const [email, setEmail] = useState("");
  const [stand, setStand] = useState<"bereit" | "laeuft" | "fertig">("bereit");
  const [grund, setGrund] = useState<string | null>(null);

  async function absenden(e: React.FormEvent) {
    e.preventDefault();
    setStand("laeuft");
    setGrund(null);
    const r = await fetch("/api/mieter/einladung", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code, email }),
    }).catch(() => null);
    const d = (await r?.json().catch(() => null)) as { ok?: boolean; grund?: string } | null;
    if (d?.ok) {
      setStand("fertig");
    } else {
      setGrund(d?.grund ?? "versand");
      setStand("bereit");
    }
  }

  if (stand === "fertig") {
    return (
      <div role="status">
        <h2>{t.postfach}</h2>
        <p>
          {t.postfachText} <strong>{email.trim()}</strong>.
        </p>
        <p className="hinweis">{t.postfachSpam}</p>
        <button type="button" data-art="still" onClick={() => setStand("bereit")}>
          {t.andereAdresse}
        </button>
      </div>
    );
  }

  return (
    <>
    <p className="hinweis">{t.einladungText}</p>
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
      {grund && (
        <p className="rueckmeldung" data-art="fehler" role="alert">
          {t[`f_${grund}` as keyof Texte] ?? t.nichtGeklappt}
        </p>
      )}
      <div className="knopfreihe">
        <button type="submit" disabled={stand === "laeuft"}>
          {stand === "laeuft" ? t.moment : t.linkSchicken}
        </button>
      </div>
    </form>
    <p className="hinweis einladung-fuss">{t.nichtSie}</p>
    </>
  );
}
