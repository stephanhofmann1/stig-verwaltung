"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Loest genau eine Zuordnung (diese Zahlung -> dieser Monat). Die Zahlung
 * selbst bleibt; ihr freier Rest erscheint danach wieder in der Pruefliste
 * unter Zahlungen und kann dort richtig verbucht oder eingeordnet werden.
 */
export function ZuordnungLoesen(p: { buchungId: string; sollId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function loesen() {
    setBusy(true);
    setFehler(null);
    try {
      const r = await fetch("/api/zahlungen/zuordnen", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          buchung_id: p.buchungId,
          soll_id: p.sollId,
          verwerfen: true,
        }),
      });
      if (!r.ok) throw new Error(`Fehler ${r.status}`);
      router.refresh();
    } catch (e) {
      setFehler(e instanceof Error ? e.message : "Fehler");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <button
        type="button"
        className="knopf-klein"
        disabled={busy}
        onClick={loesen}
        title="Diese Zahlung von diesem Monat lösen"
      >
        {busy ? "…" : "lösen"}
      </button>
      {fehler && <span className="marker" data-art="heikel">{fehler}</span>}
    </>
  );
}
