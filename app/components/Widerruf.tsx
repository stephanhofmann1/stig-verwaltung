"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BUCHUNG } from "@/lib/buchungstexte";
import type { Sprache } from "@/lib/mietertexte";

/** Widerruf in zwei Schritten: erklären, dann bestätigen (§ 356a BGB). */
export function Widerruf(p: { code: string; sprache: Sprache; ort: string; name: string; email: string; bis: string }) {
  const t = BUCHUNG[p.sprache];
  const router = useRouter();
  const [offen, setOffen] = useState(false);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState(false);

  async function ja() {
    setLaeuft(true);
    setFehler(false);
    const r = await fetch("/api/oeffentlich/buchung", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: p.code, aktion: "widerrufen" }),
    }).catch(() => null);
    setLaeuft(false);
    if (r?.ok) router.refresh();
    else setFehler(true);
  }

  return (
    <section className="buchung-widerruf">
      <p className="hinweis">{t.widerrufText} {p.bis}.</p>
      {!offen ? (
        <button type="button" data-art="still" onClick={() => setOffen(true)}>{t.widerrufen}</button>
      ) : (
        <div role="group" aria-label={t.widerrufen}>
          <p>{t.widerrufFrage} <strong>{p.ort}</strong>.</p>
          <p className="hinweis">{t.widerrufName}: {p.name}<br />{t.widerrufMail}: {p.email}</p>
          <div className="knopfreihe">
            <button type="button" data-art="gefahr" disabled={laeuft} onClick={ja}>{laeuft ? t.moment : t.widerrufJa}</button>
            <button type="button" data-art="still" disabled={laeuft} onClick={() => setOffen(false)}>{t.abbrechen}</button>
          </div>
          {fehler && <p className="rueckmeldung" data-art="fehler" role="alert">{t.f_nicht}</p>}
        </div>
      )}
    </section>
  );
}
