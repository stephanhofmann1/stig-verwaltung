"use client";

import { useMemo, useRef, useState } from "react";
import { findeEintrag, leseSortierplan, type PlanEintrag } from "@/lib/sortierplan";

/**
 * Import mit Sortierplan (lib/sortierplan.ts).
 *
 * 1. Plan einfügen: JSON, oder "gz:" und das JSON gzip-gepackt in Base64.
 * 2. Ordner wählen, auch mehrere nacheinander. Gelesen werden nur Namen
 *    und Pfade; hochgeladen wird erst nach dem Klick.
 * 3. Übernehmen: jede Datei einzeln, mit Zielordner, Bezeichnung, Art und
 *    Datum. Was schon da ist (gleicher Inhalt), wird nicht doppelt angelegt.
 *    Ein zweiter Lauf ist deshalb harmlos -- er holt nur nach, was fehlte.
 */

interface Objekt {
  id: string;
  name: string;
}

interface Zuordnung {
  datei: File;
  eintrag: PlanEintrag;
}

type Stand = "wartet" | "neu" | "da" | "fehler";

async function entpacke(text: string): Promise<string> {
  const t = text.trim();
  if (!t.startsWith("gz:")) return t;
  const bytes = Uint8Array.from(atob(t.slice(3).replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  const strom = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  return await new Response(strom).text();
}

export function AktenImport({
  bereich,
  objekte,
}: {
  bereich: { kuerzel: string; name: string };
  objekte: Objekt[];
}) {
  const [planText, setPlanText] = useState("");
  const [plan, setPlan] = useState<PlanEintrag[] | null>(null);
  const [planFehler, setPlanFehler] = useState<string | null>(null);
  const [verworfen, setVerworfen] = useState(0);
  const [dateien, setDateien] = useState<File[]>([]);
  const [stand, setStand] = useState<Record<string, { s: Stand; text?: string }>>({});
  const [laeuft, setLaeuft] = useState(false);
  const ordnerwahl = useRef<HTMLInputElement>(null);
  const halt = useRef(false);

  const hausId = useMemo(() => {
    const m = new Map<string, string>();
    objekte.forEach((o) => m.set(o.name.normalize("NFC").toLowerCase(), o.id));
    return (haus: string) =>
      haus.toLowerCase() === "allgemein" ? "allgemein" : (m.get(haus.normalize("NFC").toLowerCase()) ?? null);
  }, [objekte]);

  async function planLesen() {
    setPlanFehler(null);
    try {
      const { eintraege, verworfen } = leseSortierplan(await entpacke(planText));
      setPlan(eintraege);
      setVerworfen(verworfen);
      setPlanText("");
    } catch (e) {
      setPlan(null);
      setPlanFehler((e as Error).message);
    }
  }

  const index = useMemo(() => new Map((plan ?? []).map((e) => [e.pfad, e])), [plan]);

  /** Alle gewählten Dateien mit Planeintrag, je Pfad nur einmal. */
  const zuordnung = useMemo(() => {
    const aus = new Map<string, Zuordnung>();
    for (const d of dateien) {
      const rel = (d as File & { webkitRelativePath?: string }).webkitRelativePath || d.name;
      const e = findeEintrag(index, rel);
      if (e && !aus.has(e.pfad)) aus.set(e.pfad, { datei: d, eintrag: e });
    }
    return aus;
  }, [dateien, index]);

  const hier = [...zuordnung.values()].filter((z) => z.eintrag.bereich === bereich.kuerzel);
  const anderer = [...zuordnung.values()].filter((z) => z.eintrag.bereich !== bereich.kuerzel);
  const ohneHaus = hier.filter((z) => !hausId(z.eintrag.haus));
  const bereit = hier.filter((z) => hausId(z.eintrag.haus));
  const fehlt = (plan ?? []).filter((e) => e.bereich === bereich.kuerzel && !zuordnung.has(e.pfad));
  const zaehl = (s: Stand) => bereit.filter((z) => stand[z.eintrag.pfad]?.s === s).length;

  async function uebernehmen() {
    setLaeuft(true);
    halt.current = false;
    for (const z of bereit) {
      if (halt.current) break;
      const bisher = stand[z.eintrag.pfad]?.s;
      if (bisher === "neu" || bisher === "da") continue;
      // Erst lesen, dann senden: So ist eine Datei, die der Browser nicht
      // lesen kann (etwa nur in iCloud, nicht auf dem Mac), von einem
      // Verbindungsfehler zu unterscheiden.
      let inhalt: ArrayBuffer;
      try {
        inhalt = await z.datei.arrayBuffer();
      } catch {
        setStand((alt) => ({ ...alt, [z.eintrag.pfad]: { s: "fehler", text: "Datei ließ sich nicht lesen (liegt sie nur in iCloud?)" } }));
        continue;
      }
      const form = new FormData();
      form.set("bereich", hausId(z.eintrag.haus)!);
      form.set("quelle", "import");
      form.append("datei", new File([inhalt], z.datei.name, { type: z.datei.type }));
      form.append("pfad", z.eintrag.pfad);
      form.append(
        "angabe",
        JSON.stringify({
          ordner: z.eintrag.ordner,
          bezeichnung: z.eintrag.bezeichnung,
          art: z.eintrag.art,
          datum: z.eintrag.datum,
        }),
      );
      let neu: { s: Stand; text?: string };
      try {
        const r = await fetch("/api/akten", { method: "POST", body: form });
        const d = await r.json().catch(() => null);
        const e = d?.ergebnisse?.[0];
        neu = !r.ok || !e
          ? { s: "fehler", text: d?.fehler ?? `Fehler ${r.status}` }
          : !e.ok
            ? { s: "fehler", text: e.fehler }
            : e.neu
              ? { s: "neu" }
              : { s: "da", text: e.ordner ? `liegt schon in ${e.ordner}` : undefined };
      } catch (e) {
        neu = { s: "fehler", text: (e as Error).message };
      }
      setStand((alt) => ({ ...alt, [z.eintrag.pfad]: neu }));
    }
    setLaeuft(false);
  }

  const fehlerListe = bereit.filter((z) => stand[z.eintrag.pfad]?.s === "fehler");
  const fertig = zaehl("neu") + zaehl("da") + zaehl("fehler");

  return (
    <div className="import-sortierplan">
      <p className="hinweis">
        Bereich: <strong>{bereich.name}</strong>. Übernommen werden nur Dateien, die im Plan für diesen Bereich stehen.
      </p>

      <section className="karte">
        <h2 className="karte-titel">1. Sortierplan</h2>
        {plan ? (
          <p>
            <strong>{plan.length}</strong> Einträge geladen
            {verworfen ? `, ${verworfen} unbrauchbare Zeilen übersprungen` : ""}.{" "}
            <button type="button" className="textknopf" onClick={() => setPlan(null)}>Anderen Plan laden</button>
          </p>
        ) : (
          <>
            <label className="feld">
              <span>Plan einfügen</span>
              <textarea
                name="sortierplan"
                rows={4}
                value={planText}
                onChange={(e) => setPlanText(e.target.value)}
                placeholder='[{"pfad":"Gießen/…","bereich":"stig","haus":"Westanlage 9","ordner":"Mieter",…}]'
              />
            </label>
            <div className="knopfreihe">
              <button type="button" onClick={planLesen} disabled={!planText.trim()}>Plan laden</button>
            </div>
            {planFehler && <p className="rueckmeldung" data-art="fehler">{planFehler}</p>}
          </>
        )}
      </section>

      <section className="karte">
        <h2 className="karte-titel">2. Ordner aus iCloud wählen</h2>
        <p className="hinweis">Mehrere Ordner nacheinander wählen geht. Es wird noch nichts hochgeladen.</p>
        <div className="knopfreihe">
          <button type="button" data-art="still" disabled={!plan || laeuft} onClick={() => ordnerwahl.current?.click()}>
            Ordner wählen
          </button>
          <input
            ref={ordnerwahl}
            type="file"
            multiple
            hidden
            data-zweck="sortierplan-ordner"
            onChange={(e) => {
              const neu = Array.from(e.target.files ?? []);
              setDateien((alt) => [...alt, ...neu]);
              e.target.value = "";
            }}
            {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
          />
        </div>
        {plan && dateien.length > 0 && (
          <ul className="import-zahlen">
            <li><strong>{bereit.length}</strong> Dateien bereit für {bereich.name}</li>
            {anderer.length > 0 && (
              <li>{anderer.length} gehören in einen anderen Bereich – nach dem Wechsel dort übernehmen</li>
            )}
            {ohneHaus.length > 0 && (
              <li>
                {ohneHaus.length} mit unbekanntem Haus:{" "}
                {[...new Set(ohneHaus.map((z) => z.eintrag.haus))].join(", ")}
              </li>
            )}
            {fehlt.length > 0 && <li>{fehlt.length} Einträge des Plans noch nicht gefunden</li>}
          </ul>
        )}
      </section>

      <section className="karte">
        <h2 className="karte-titel">3. Übernehmen</h2>
        <div className="knopfreihe">
          <button type="button" disabled={!bereit.length || laeuft} onClick={uebernehmen}>
            {fertig ? "Fehlende nachholen" : `${bereit.length} Dateien übernehmen`}
          </button>
          {laeuft && (
            <button type="button" data-art="still" onClick={() => (halt.current = true)}>Anhalten</button>
          )}
        </div>
        {(laeuft || fertig > 0) && (
          <div className="meldung" data-art={zaehl("fehler") ? "info" : "gut"} data-import-stand="">
            <strong>{laeuft ? "Läuft" : "Fertig"}</strong>
            {fertig} von {bereit.length}: {zaehl("neu")} neu abgelegt, {zaehl("da")} waren schon da, {zaehl("fehler")} Fehler
            <progress value={fertig} max={bereit.length} />
          </div>
        )}
        {fehlerListe.length > 0 && (
          <ul className="import-fehler">
            {fehlerListe.slice(0, 30).map((z) => (
              <li key={z.eintrag.pfad}>
                {z.eintrag.pfad}: {stand[z.eintrag.pfad]?.text}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
