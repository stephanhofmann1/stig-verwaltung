"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

/**
 * Einen Stand der Miethistorie eintragen: ab wann welcher Betrag gilt und
 * welches Schreiben aus den Akten das belegt (Mietvertrag, Mieterhöhung,
 * Zustimmung). Gleiches Datum wie ein vorhandener Stand ersetzt ihn.
 *
 * Nach dem Speichern gleicht das Portal die Sollstellungen an und sagt,
 * was es berichtigt hat -- und wo eine schon zugeordnete Zahlung einer
 * Berichtigung im Weg steht.
 */
export function MietverlaufFormular(p: {
  mietverhaeltnisId: string;
  belege: Array<{ id: string; name: string }>;
  staende: Array<{ giltAb: string }>;
}) {
  const router = useRouter();
  const [, start] = useTransition();
  const [giltAb, setGiltAb] = useState("");
  const [kalt, setKalt] = useState("");
  const [nk, setNk] = useState("");
  const [gesamt, setGesamt] = useState("");
  const [grund, setGrund] = useState("mieterhoehung");
  const [dokument, setDokument] = useState("");
  const [beleg, setBeleg] = useState("");
  const [busy, setBusy] = useState(false);
  const [meldung, setMeldung] = useState<{ art: "ok" | "fehler"; text: string } | null>(null);

  async function senden(methode: "POST" | "DELETE", body: Record<string, unknown>) {
    setBusy(true);
    setMeldung(null);
    try {
      const r = await fetch("/api/mietanpassung", {
        method: methode,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mietverhaeltnis_id: p.mietverhaeltnisId, ...body }),
      });
      const d = await r.json();
      if (!r.ok) {
        setMeldung({ art: "fehler", text: d.fehler ?? "Speichern fehlgeschlagen." });
        return;
      }
      const s = d.sollstellungen as {
        angelegt: number; berichtigt: number; entfernt: number;
        konflikte: Array<{ monat: string }>;
      };
      const teile = [
        s.angelegt && `${s.angelegt} Monate angelegt`,
        s.berichtigt && `${s.berichtigt} berichtigt`,
        s.entfernt && `${s.entfernt} entfernt`,
      ].filter(Boolean);
      const konflikt = s.konflikte.length
        ? ` ${s.konflikte.length} Monat(e) nicht berichtigt, weil darauf schon mehr bezahlt ist: ${s.konflikte.map((k) => k.monat.slice(0, 7)).join(", ")}.`
        : "";
      setMeldung({
        art: s.konflikte.length ? "fehler" : "ok",
        text: `Gespeichert. ${teile.length ? teile.join(", ") + "." : "Sollstellungen passten schon."}${konflikt}`,
      });
      start(() => router.refresh());
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="formularblock">
      <summary>Mietstand eintragen</summary>
      <div className="formularraster">
        <label>
          Gilt ab
          <input type="date" value={giltAb} onChange={(e) => setGiltAb(e.target.value)} />
        </label>
        <label>
          Kaltmiete
          <input inputMode="decimal" value={kalt} onChange={(e) => setKalt(e.target.value)} />
        </label>
        <label>
          Nebenkosten
          <input inputMode="decimal" value={nk} onChange={(e) => setNk(e.target.value)} />
        </label>
        <label>
          Gesamtmiete (wenn pauschal)
          <input inputMode="decimal" value={gesamt} onChange={(e) => setGesamt(e.target.value)} />
        </label>
        <label>
          Grund
          <select value={grund} onChange={(e) => setGrund(e.target.value)}>
            <option value="vertrag">Mietvertrag</option>
            <option value="mieterhoehung">Mieterhöhung</option>
            <option value="vereinbarung">Vereinbarung / Nachtrag</option>
            <option value="nebenkosten">Anpassung Nebenkosten</option>
            <option value="korrektur">Korrektur</option>
          </select>
        </label>
        <label>
          Beleg aus den Akten
          <select value={dokument} onChange={(e) => setDokument(e.target.value)}>
            <option value="">— keiner —</option>
            {p.belege.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </label>
        <label>
          Fundstelle / Notiz
          <input value={beleg} onChange={(e) => setBeleg(e.target.value)}
                 placeholder="z. B. Zustimmung vom 11.04.2025, § 3" />
        </label>
      </div>
      <div className="knopfreihe">
        <button
          disabled={busy || !giltAb}
          onClick={() =>
            senden("POST", {
              gilt_ab: giltAb,
              kaltmiete: kalt || null,
              nebenkosten: nk || null,
              gesamtmiete: gesamt || null,
              grund,
              dokument_id: dokument || null,
              beleg: beleg || null,
            })
          }
        >
          Speichern
        </button>
        {p.staende.length > 0 && (
          <select
            defaultValue=""
            onChange={(e) => {
              const v = e.target.value;
              e.target.value = "";
              if (v) senden("DELETE", { gilt_ab: v });
            }}
            aria-label="Stand entfernen"
          >
            <option value="">Stand entfernen …</option>
            {p.staende.map((s) => (
              <option key={s.giltAb} value={s.giltAb}>
                ab {s.giltAb}
              </option>
            ))}
          </select>
        )}
        {meldung && (
          <span className="rueckmeldung" data-art={meldung.art}>
            {meldung.text}
          </span>
        )}
      </div>
    </details>
  );
}
