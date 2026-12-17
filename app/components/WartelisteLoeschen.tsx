"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { BUCHUNG } from "@/lib/buchungstexte";
import type { Sprache } from "@/lib/mietertexte";

export function WartelisteLoeschen({ code, sprache }: { code: string; sprache: Sprache }) {
  const t = BUCHUNG[sprache];
  const router = useRouter();
  const [frage, setFrage] = useState(false);
  const [fehler, setFehler] = useState(false);
  async function ja() {
    const r = await fetch("/api/oeffentlich/warteliste", {
      method: "DELETE",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code }),
    }).catch(() => null);
    if (r?.ok) router.refresh();
    else setFehler(true);
  }
  return frage ? (
    <>
      <p>{t.wlFrage}</p>
      <div className="knopfreihe">
        <button type="button" data-art="gefahr" onClick={ja}>{t.wlJa}</button>
        <button type="button" data-art="still" onClick={() => setFrage(false)}>{t.abbrechen}</button>
      </div>
      {fehler && <p className="rueckmeldung" data-art="fehler" role="alert">{t.f_nicht}</p>}
    </>
  ) : (
    <button type="button" data-art="still" onClick={() => setFrage(true)}>{t.wlLoeschen}</button>
  );
}
