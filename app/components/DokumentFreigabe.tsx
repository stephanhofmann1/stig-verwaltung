"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

/** Schaltet um, ob der Mieter dieses Dokument in seinem Bereich sieht. */
export function DokumentFreigabe({ id, sichtbar }: { id: string; sichtbar: boolean }) {
  const router = useRouter();
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState("");

  async function umschalten() {
    setLaeuft(true);
    setFehler("");
    const r = await fetch(`/api/dokumente/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mieter_sichtbar: !sichtbar }),
    }).catch(() => null);
    setLaeuft(false);
    if (!r?.ok) {
      const d = (await r?.json().catch(() => null)) as { fehler?: string } | null;
      setFehler(d?.fehler ?? "Nicht gespeichert. Bitte noch einmal versuchen.");
      return;
    }
    router.refresh();
  }

  return (
    <>
      <button type="button" data-art="still" className="knopf-klein" onClick={umschalten} disabled={laeuft}>
        {sichtbar ? "Vor dem Mieter verbergen" : "Dem Mieter zeigen"}
      </button>
      {fehler && <span className="rueckmeldung" data-art="fehler">{fehler}</span>}
    </>
  );
}
