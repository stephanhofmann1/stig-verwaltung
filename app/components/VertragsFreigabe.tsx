"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { dokumentUrl } from "./DokumentArten";

export interface VertragZeile {
  id: string;
  name: string;
  sichtbar: boolean;
  mieter: string;
  einheit: string;
  objekt: string;
}

/** Eingescannte Mietverträge gesammelt freigeben -- nach Ansicht der Liste. */
export function VertragsFreigabe({ vertraege }: { vertraege: VertragZeile[] }) {
  const router = useRouter();
  const offen = vertraege.filter((v) => !v.sichtbar);
  const [ohne, setOhne] = useState<string[]>([]);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState("");
  const wahl = offen.filter((v) => !ohne.includes(v.id));

  async function freigeben() {
    setLaeuft(true);
    setFehler("");
    const schief: string[] = [];
    for (const v of wahl) {
      const r = await fetch(`/api/dokumente/${v.id}`, {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mieter_sichtbar: true }),
      }).catch(() => null);
      if (!r?.ok) schief.push(v.mieter);
    }
    setLaeuft(false);
    if (schief.length > 0) setFehler(`Nicht freigegeben: ${schief.join(", ")}. Bitte noch einmal versuchen.`);
    router.refresh();
  }

  if (offen.length === 0) return <p className="hinweis">Alle hinterlegten Verträge sind für ihre Mieter sichtbar.</p>;
  return (
    <>
      <p className="hinweis">
        Jeder Mieter sieht nur seinen eigenen Vertrag. Bitte kurz prüfen, ob Datei und Name zusammenpassen.
      </p>
      <ul className="freigabeliste">
        {offen.map((v) => (
          <li key={v.id}>
            <label className="haken">
              <input
                type="checkbox"
                checked={!ohne.includes(v.id)}
                onChange={(e) => setOhne((o) => (e.target.checked ? o.filter((x) => x !== v.id) : [...o, v.id]))}
              />
              <span>
                {v.mieter} <span className="hinweis">{v.objekt}, {v.einheit}</span>
              </span>
            </label>
            <a href={dokumentUrl(v.id)} target="_blank" rel="noreferrer">{v.name}</a>
          </li>
        ))}
      </ul>
      <div className="knopfreihe">
        <button type="button" disabled={laeuft || wahl.length === 0} onClick={freigeben}>
          {laeuft ? "Wird freigegeben …" : `${wahl.length} ${wahl.length === 1 ? "Vertrag" : "Verträge"} freigeben`}
        </button>
      </div>
      {fehler && <p className="rueckmeldung" data-art="fehler" role="alert">{fehler}</p>}
    </>
  );
}
