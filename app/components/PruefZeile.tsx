"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { EINNAHME_ARTEN, type EinnahmeArt } from "@/lib/einnahmeart";

interface Option {
  id: string;
  label: string;
  offen: string;
}

interface Props {
  buchungId: string;
  buchungstag: string;
  betrag: string;
  absender: string | null;
  verwendungszweck: string | null;
  begruendung: string;
  vorschlagSollId: string | null;
  vorschlagBetrag: number;
  /** Noch nicht zugeordneter Rest der Buchung (bei Teilzuordnung kleiner als der Betrag). */
  rest?: number;
  optionen: Option[];
}

/*
 * Die beiden Felder trugen ihre Gestaltung Eigenschaft fuer Eigenschaft im
 * Markup -- mit der Altmarke fuer den SEITENhintergrund als Feldfarbe und
 * der Haarlinie als Rand. Beides kommt jetzt aus Abschnitt 12 von
 * globals.css. Die Breitenangaben sind mitgefallen: fuer "schmales
 * Zahlenfeld" gibt es keine Klasse, in der Knopfreihe schrumpfen die Felder
 * von allein mit.
 */
export function PruefZeile(p: Props) {
  const router = useRouter();
  const [sollId, setSollId] = useState(p.vorschlagSollId ?? "");
  const [betrag, setBetrag] = useState(p.vorschlagBetrag.toFixed(2));
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [, start] = useTransition();
  // Zweite Möglichkeit neben "Zuordnen": Der Eingang ist gar keine Miete
  // (Kaution, Darlehen, Einlage, Erstattung ...). Dann wird er eingeordnet
  // statt zugeordnet und hält die Mahnfreigabe nicht länger auf.
  const [art, setArt] = useState<EinnahmeArt | "">("");
  const [vermerk, setVermerk] = useState("");

  async function einordnen() {
    if (!art || !vermerk.trim()) {
      setFehler("Bitte Art wählen und einen kurzen Vermerk schreiben.");
      return;
    }
    setBusy(true);
    setFehler(null);
    try {
      const r = await fetch("/api/zahlungen/einordnen", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ buchung_id: p.buchungId, art, vermerk }),
      });
      const d = await r.json();
      if (!r.ok) {
        setFehler(d.fehler ?? "Einordnen fehlgeschlagen.");
        return;
      }
      start(() => router.refresh());
    } finally {
      setBusy(false);
    }
  }

  async function bestaetigen() {
    if (!sollId) {
      setFehler("Bitte zuerst eine Sollstellung auswählen.");
      return;
    }
    setBusy(true);
    setFehler(null);
    try {
      const r = await fetch("/api/zahlungen/zuordnen", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          buchung_id: p.buchungId,
          soll_id: sollId,
          betrag: Number(betrag.replace(",", ".")),
        }),
      });
      const d = await r.json();
      if (!r.ok) {
        setFehler(d.fehler ?? "Zuordnung fehlgeschlagen.");
        return;
      }
      start(() => router.refresh());
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="entwurf">
      <div className="entwurf-kopf">
        <strong className="ziffern">{p.betrag}</strong>
        <span className="ziffern">{p.buchungstag}</span>
        {p.absender && <span>von {p.absender}</span>}
      </div>

      {p.verwendungszweck && (
        <p className="eintrag-text">
          {p.verwendungszweck}
        </p>
      )}
      <p className="entwurf-notiz">{p.begruendung}</p>

      <div className="knopfreihe">
        <select
          value={sollId}
          onChange={(e) => {
            setSollId(e.target.value);
            const o = p.optionen.find((x) => x.id === e.target.value);
            if (o) setBetrag(Number(o.offen).toFixed(2));
            setFehler(null);
          }}
          aria-label="Sollstellung"
        >
          <option value="">— Mieter und Monat wählen —</option>
          {p.optionen.map((o) => (
            <option key={o.id} value={o.id}>
              {o.label} · offen {Number(o.offen).toFixed(2)} €
            </option>
          ))}
        </select>

        <input
          value={betrag}
          onChange={(e) => setBetrag(e.target.value)}
          inputMode="decimal"
          aria-label="Zuzuordnender Betrag"
          className="ziffern betrag"
        />

        <button onClick={bestaetigen} disabled={busy}>
          {busy ? "Bucht…" : "Zuordnen"}
        </button>
        {fehler && (
          <span className="rueckmeldung" data-art="fehler">
            {fehler}
          </span>
        )}
      </div>

      <div className="knopfreihe">
        <select
          value={art}
          onChange={(e) => {
            setArt(e.target.value as EinnahmeArt | "");
            setFehler(null);
          }}
          aria-label="Keine Miete, sondern"
        >
          <option value="">— keine Miete, sondern … —</option>
          {(Object.keys(EINNAHME_ARTEN) as EinnahmeArt[]).map((k) => (
            <option key={k} value={k}>
              {EINNAHME_ARTEN[k]}
            </option>
          ))}
        </select>
        <input
          value={vermerk}
          onChange={(e) => setVermerk(e.target.value)}
          placeholder="Vermerk, z. B. Kaution Zimmer 4"
          aria-label="Vermerk zur Einordnung"
        />
        <button onClick={einordnen} disabled={busy}>
          Einordnen
        </button>
      </div>
    </section>
  );
}
