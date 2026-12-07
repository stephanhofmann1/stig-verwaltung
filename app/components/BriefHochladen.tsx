"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

/**
 * Eine fertige PDF als Brief anlegen (z. B. eine Nebenkostenabrechnung).
 *
 * Die Anschrift wird nicht abgefragt, sondern aus dem Fenster der ersten
 * Seite gelesen. Steht dort nichts Brauchbares, wird die Datei abgewiesen
 * -- mit dem, was gelesen wurde. Mehrere Dateien auf einmal gehen: Jede
 * wird ein eigener Brief.
 */
export function BriefHochladen() {
  const router = useRouter();
  const feld = useRef<HTMLInputElement>(null);
  const [art, setArt] = useState("nebenkostenabrechnung");
  const [einschreiben, setEinschreiben] = useState("einwurf");
  const [farbe, setFarbe] = useState(true);
  const [laeuft, setLaeuft] = useState(false);
  const [meldungen, setMeldungen] = useState<{ art: "ok" | "fehler"; text: string }[]>([]);

  async function hochladen() {
    const dateien = Array.from(feld.current?.files ?? []);
    if (dateien.length === 0) return;
    setLaeuft(true);
    const neu: { art: "ok" | "fehler"; text: string }[] = [];
    try {
      for (const datei of dateien) {
        const f = new FormData();
        f.set("datei", datei);
        f.set("art", art);
        f.set("einschreiben", einschreiben);
        f.set("farbe", farbe ? "ja" : "nein");
        const r = await fetch("/api/briefe", { method: "POST", body: f });
        const d = (await r.json()) as { fehler?: string; anschrift?: string[] };
        neu.push(
          r.ok
            ? { art: "ok", text: `${datei.name}: angelegt für ${(d.anschrift ?? []).join(", ")}` }
            : { art: "fehler", text: `${datei.name}: ${d.fehler ?? "abgewiesen"}` },
        );
      }
      setMeldungen(neu);
      if (feld.current) feld.current.value = "";
      router.refresh();
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <section className="karte">
      <h2>PDF als Brief anlegen</h2>
      <div style={{ maxWidth: "32rem" }}>
        <label>
          Dateien (PDF, Anschrift im Fenster nach DIN 5008 Form B)
          <input className="feld" ref={feld} type="file" accept="application/pdf" multiple />
        </label>
        <label>
          Art
          <select className="feld" value={art} onChange={(e) => setArt(e.target.value)}>
            <option value="nebenkostenabrechnung">Nebenkostenabrechnung</option>
            <option value="mahnung">Mahnung</option>
            <option value="zahlungserinnerung">Zahlungserinnerung</option>
            <option value="sonstiges">Sonstiger Brief</option>
          </select>
        </label>
        <label>
          Versandart
          <select className="feld" value={einschreiben} onChange={(e) => setEinschreiben(e.target.value)}>
            <option value="einwurf">Einwurf-Einschreiben (Zugangsnachweis)</option>
            <option value="uebergabe">Übergabe-Einschreiben</option>
            <option value="kein">Einfacher Brief</option>
          </select>
        </label>
        <label>
          <input type="checkbox" checked={farbe} onChange={(e) => setFarbe(e.target.checked)} /> in Farbe drucken
        </label>
        <div className="knopfreihe">
          <button onClick={hochladen} disabled={laeuft}>
            {laeuft ? "Prüft …" : "Anlegen"}
          </button>
        </div>
        {meldungen.map((m, i) => (
          <div key={i} className="rueckmeldung" data-art={m.art === "fehler" ? "fehler" : "gut"}>
            {m.text}
          </div>
        ))}
      </div>
    </section>
  );
}
