"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** Hebt die Einordnung "keine Miete" eines Eingangs auf. */
export function EinordnungAufheben(p: { buchungId: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);

  async function aufheben() {
    setBusy(true);
    setFehler(null);
    try {
      const r = await fetch("/api/zahlungen/einordnen", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ buchung_id: p.buchungId, aufheben: true }),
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
        onClick={aufheben}
        data-buchung={p.buchungId}
      >
        {busy ? "…" : "Einordnung aufheben"}
      </button>
      {fehler && <span className="marker" data-art="heikel">{fehler}</span>}
    </>
  );
}
