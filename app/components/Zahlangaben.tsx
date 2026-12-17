"use client";

import { useState } from "react";
import { BUCHUNG } from "@/lib/buchungstexte";
import type { Sprache } from "@/lib/mietertexte";

/** Überweisung: zum Kopieren am Handy, zum Scannen am Rechner. */
export function Zahlangaben(p: {
  sprache: Sprache; empfaenger: string; iban: string; betrag: string; zweck: string; qr: string;
}) {
  const t = BUCHUNG[p.sprache];
  const [kopiert, setKopiert] = useState("");
  const zeile = (name: string, wert: string, roh = wert) => (
    <div>
      <dt>{name}</dt>
      <dd>
        <strong>{wert}</strong>
        <button
          type="button" data-art="still" className="knopf-klein" aria-label={`${name}: ${t.kopieren}`}
          onClick={() => navigator.clipboard?.writeText(roh).then(() => setKopiert(name), () => {})}
        >
          {kopiert === name ? t.kopiert : t.kopieren}
        </button>
      </dd>
    </div>
  );
  return (
    <div className="zahlangaben">
      <dl>
        {zeile(t.empfaenger, p.empfaenger)}
        {zeile("IBAN", p.iban, p.iban.replace(/\s/g, ""))}
        {zeile(t.betrag, p.betrag, p.betrag.replace(/[^\d,.]/g, ""))}
        {zeile(t.zweck, p.zweck)}
      </dl>
      <figure>
        <div role="img" aria-label="GiroCode" dangerouslySetInnerHTML={{ __html: p.qr }} />
        <figcaption>{t.qr}</figcaption>
      </figure>
    </div>
  );
}
