"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";

/**
 * "An …" im Kopf der Entwurfskarte -- zum Anklicken und Ändern.
 *
 * Entstanden am 01.12.2026. Ein Entwurf ohne Mailadresse (etwa aus dem
 * Fenster "Neuer Vorgang", wenn der Kontakt nur einen Namen hatte) liess
 * sich in der Akte nicht mehr senden: Es gab keinen Ort, die Adresse
 * nachzutragen. Jetzt ist die Zeile selbst das Feld, wie das An-Feld in
 * Mail: anklicken, Adresse eintragen, Eingabe.
 *
 * Fehlt die Adresse, steht das in Orange da -- das ist der Grund, warum
 * "Senden" nicht geht, und er soll an der Stelle stehen, an der man ihn
 * behebt.
 *
 * Gespeichert wird ueber PATCH /api/entwurf/[id] mit `an_emails`. Dort
 * wird geprueft, protokolliert und -- wenn der Kontakt noch keine Adresse
 * hat -- die Adresse auch an ihm gespeichert.
 */
export function EmpfaengerFeld({
  id,
  empfaenger,
  geaendert,
  blockiert,
}: {
  id: string;
  empfaenger: string[];
  geaendert: (neu: string[]) => void;
  blockiert?: boolean;
}) {
  const router = useRouter();
  const [offen, setOffen] = useState(false);
  const [wert, setWert] = useState(empfaenger.join(", "));
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const feld = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (offen) feld.current?.focus();
  }, [offen]);

  async function speichern() {
    setBusy(true);
    setFehler(null);
    try {
      const r = await fetch(`/api/entwurf/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ an_emails: wert }),
      });
      const d = (await r.json().catch(() => ({}))) as { ok?: boolean; fehler?: string; an_emails?: string[] };
      if (!r.ok || !d.ok || !d.an_emails) {
        setFehler(d.fehler ?? "Das hat nicht geklappt.");
        return;
      }
      geaendert(d.an_emails);
      setWert(d.an_emails.join(", "));
      setOffen(false);
      // Die Akte zeigt Kontakt und Änderungen -- beides kann sich mit
      // der neuen Adresse geändert haben.
      router.refresh();
    } catch (e) {
      setFehler((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  if (!offen) {
    const leer = empfaenger.length === 0;
    return (
      <button
        type="button"
        className="empfaenger"
        data-leer={leer ? "ja" : undefined}
        onClick={() => {
          setWert(empfaenger.join(", "));
          setFehler(null);
          setOffen(true);
        }}
        disabled={blockiert}
        title="Empfänger ändern"
      >
        {leer ? "Empfänger fehlt – eintragen" : <>An {empfaenger.join(", ")}</>}
      </button>
    );
  }

  return (
    <span className="empfaenger-bearbeiten">
      <label>
        <span className="unsichtbar">Empfänger</span>
        <input
          ref={feld}
          type="text"
          inputMode="email"
          autoComplete="email"
          value={wert}
          onChange={(e) => setWert(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              void speichern();
            }
            if (e.key === "Escape") setOffen(false);
          }}
          placeholder="name@beispiel.de – mehrere mit Komma"
          disabled={busy}
        />
      </label>
      <button type="button" onClick={() => void speichern()} disabled={busy || !wert.trim()}>
        {busy ? "Speichert…" : "Übernehmen"}
      </button>
      <button type="button" data-art="still" onClick={() => setOffen(false)} disabled={busy}>
        Abbrechen
      </button>
      {fehler && (
        <span className="rueckmeldung" data-art="fehler" role="alert">
          {fehler}
        </span>
      )}
    </span>
  );
}
