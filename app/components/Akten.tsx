"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BRIEF_STATUS_TEXT } from "@/lib/briefstatus";
import { ARTEN, ART_TEXT, dokumentUrl, groesse } from "./DokumentArten";

/**
 * Die Akten: links der Ordnerbaum, rechts der Inhalt -- wie im Finder.
 *
 * Alles läuft über /api/akten. Der Baum kommt bei jedem Ordnerwechsel neu
 * mit, damit die Zahlen stimmen, wenn gerade etwas hochgeladen wurde.
 *
 * "Ordner hochladen" ist der Weg aus iCloud hierher: Einen ganzen Ordner
 * auswählen, der Browser schickt jede Datei mit ihrem Pfad darin, und die
 * Unterordner entstehen hier genauso. Was schon da ist (gleicher Inhalt),
 * wird nicht doppelt angelegt.
 */

interface Knoten {
  name: string;
  pfad: string;
  anzahl: number;
  gesamt: number;
  kinder: Knoten[];
}

interface Dok {
  id: string;
  art: string;
  bezeichnung: string | null;
  dateiname: string;
  mime_typ: string | null;
  groesse_bytes: string | null;
  ordner: string;
  objekt_id: string | null;
  objekt: string | null;
  dokumentdatum: string | null;
  absender: string | null;
  quelle: string;
  vorgang_id: string | null;
  angelegt_am: string;
  mietverhaeltnis_id?: string | null;
  brief_status?: string | null;
}

interface Objekt {
  id: string;
  name: string;
}

const STAPEL = 10;

function datumKurz(iso: string | null): string {
  if (!iso) return "";
  const d = iso.slice(0, 10).split("-");
  return d.length === 3 ? `${d[2]}.${d[1]}.${d[0]}` : iso;
}

function alleOrdner(k: Knoten | null, aus: string[] = []): string[] {
  if (!k) return aus;
  if (k.pfad) aus.push(k.pfad);
  k.kinder.forEach((c) => alleOrdner(c, aus));
  return aus;
}

export function Akten({
  objekte,
  darfSchreiben,
  start,
}: {
  objekte: Objekt[];
  darfSchreiben: boolean;
  start: { bereich: string; ordner: string };
}) {
  const [bereich, setBereich] = useState(start.bereich);
  const [ordner, setOrdner] = useState(start.ordner);
  const [baum, setBaum] = useState<Knoten | null>(null);
  const [dokumente, setDokumente] = useState<Dok[]>([]);
  const [suche, setSuche] = useState("");
  const [treffer, setTreffer] = useState<Dok[] | null>(null);
  // Nur der erste Ladevorgang zeigt "Wird geladen"; danach bleibt der alte
  // Inhalt stehen, bis der neue da ist -- wie im Finder.
  const [laedt, setLaedt] = useState(true);
  const [meldung, setMeldung] = useState<{ art: "gut" | "fehler" | "info"; text: string } | null>(null);
  const [fortschritt, setFortschritt] = useState<{ fertig: number; gesamt: number } | null>(null);
  const [bearbeite, setBearbeite] = useState<string | null>(null);
  const dateien = useRef<HTMLInputElement>(null);
  const ordnerwahl = useRef<HTMLInputElement>(null);

  /** Baum und Ordnerinhalt neu holen. Alle Zustände erst nach der Antwort. */
  const holen = useCallback(
    (b: string, o: string) =>
      fetch(`/api/akten?bereich=${encodeURIComponent(b)}&ordner=${encodeURIComponent(o)}`)
        .then(async (r) => ({ r, d: await r.json().catch(() => null) }))
        .then(({ r, d }) => {
          setLaedt(false);
          if (!r.ok || !d) {
            setMeldung({ art: "fehler", text: d?.fehler ?? `Fehler ${r.status}` });
            return;
          }
          setBaum(d.baum);
          setDokumente(d.dokumente);
        }),
    [],
  );
  const lade = holen;

  useEffect(() => {
    holen(bereich, ordner);
    // Die Adresse mitführen, damit Neuladen und Zurück an derselben Stelle landen.
    const u = new URL(window.location.href);
    u.searchParams.set("bereich", bereich);
    if (ordner) u.searchParams.set("ordner", ordner);
    else u.searchParams.delete("ordner");
    window.history.replaceState(null, "", u.toString());
  }, [bereich, ordner, holen]);

  async function sucheStarten(e: React.FormEvent) {
    e.preventDefault();
    if (!suche.trim()) {
      setTreffer(null);
      return;
    }
    const r = await fetch(`/api/akten?bereich=${encodeURIComponent(bereich)}&ueberall=1&suche=${encodeURIComponent(suche)}`);
    const d = await r.json().catch(() => null);
    setTreffer(r.ok && d ? d.treffer : []);
  }

  async function hochladen(liste: FileList | null, mitPfad: boolean) {
    if (!liste || liste.length === 0) return;
    const alle = Array.from(liste).filter((f) => !f.name.startsWith("."));
    setMeldung(null);
    setFortschritt({ fertig: 0, gesamt: alle.length });
    let neu = 0;
    let doppelt = 0;
    const fehler: string[] = [];
    for (let i = 0; i < alle.length; i += STAPEL) {
      const teil = alle.slice(i, i + STAPEL);
      const form = new FormData();
      form.set("bereich", bereich);
      form.set("ordner", ordner);
      if (mitPfad) form.set("quelle", "import");
      for (const f of teil) {
        form.append("datei", f);
        form.append("pfad", mitPfad ? (f as File & { webkitRelativePath?: string }).webkitRelativePath || f.name : f.name);
      }
      const r = await fetch("/api/akten", { method: "POST", body: form });
      const d = await r.json().catch(() => null);
      if (!r.ok || !d) {
        teil.forEach((f) => fehler.push(`${f.name}: ${d?.fehler ?? `Fehler ${r.status}`}`));
      } else {
        for (const e of d.ergebnisse as Array<{ name: string; ok: boolean; neu?: boolean; fehler?: string }>) {
          if (!e.ok) fehler.push(`${e.name}: ${e.fehler}`);
          else if (e.neu) neu++;
          else doppelt++;
        }
      }
      setFortschritt({ fertig: Math.min(i + STAPEL, alle.length), gesamt: alle.length });
    }
    setFortschritt(null);
    if (dateien.current) dateien.current.value = "";
    if (ordnerwahl.current) ordnerwahl.current.value = "";
    setMeldung({
      art: fehler.length ? "info" : "gut",
      text:
        `${neu} neu abgelegt` +
        (doppelt ? `, ${doppelt} waren schon da` : "") +
        (fehler.length ? `, ${fehler.length} nicht übernommen: ${fehler.slice(0, 5).join(" · ")}${fehler.length > 5 ? " …" : ""}` : "") +
        ".",
    });
    lade(bereich, ordner);
  }

  async function aendere(id: string, a: Record<string, string>) {
    const r = await fetch(`/api/akten/${id}`, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(a),
    });
    const d = await r.json().catch(() => null);
    if (!r.ok) {
      setMeldung({ art: "fehler", text: d?.fehler ?? `Fehler ${r.status}` });
      return;
    }
    setBearbeite(null);
    lade(bereich, ordner);
    if (treffer) setTreffer(treffer.map((t) => (t.id === id && d?.dokument ? d.dokument : t)));
  }

  async function loesche(id: string) {
    const r = await fetch(`/api/dokumente/${id}`, { method: "DELETE" });
    if (!r.ok) {
      const d = await r.json().catch(() => null);
      setMeldung({ art: "fehler", text: d?.fehler ?? `Fehler ${r.status}` });
      return;
    }
    setBearbeite(null);
    lade(bereich, ordner);
    if (treffer) setTreffer(treffer.filter((t) => t.id !== id));
  }

  function neuerOrdner() {
    const name = window.prompt("Name des neuen Ordners");
    if (!name || !name.trim()) return;
    setOrdner(ordner ? `${ordner}/${name.trim()}` : name.trim());
  }

  const krumen = ordner ? ordner.split("/") : [];
  const liste = treffer ?? dokumente;
  const ordnerListe = alleOrdner(baum);

  return (
    <div className="akten">
      <div className="akten-kopf">
        <div className="segmente" role="tablist" aria-label="Bereich">
          <button
            type="button"
            role="tab"
            aria-selected={bereich === "allgemein"}
            data-aktiv={bereich === "allgemein" ? "ja" : undefined}
            onClick={() => { setBereich("allgemein"); setOrdner(""); setTreffer(null); }}
          >
            Allgemein
          </button>
          {objekte.map((o) => (
            <button
              key={o.id}
              type="button"
              role="tab"
              aria-selected={bereich === o.id}
              data-aktiv={bereich === o.id ? "ja" : undefined}
              onClick={() => { setBereich(o.id); setOrdner(""); setTreffer(null); }}
            >
              {o.name}
            </button>
          ))}
        </div>
        <form className="akten-suche" onSubmit={sucheStarten} role="search">
          <input
            type="search"
            value={suche}
            onChange={(e) => { setSuche(e.target.value); if (!e.target.value) setTreffer(null); }}
            placeholder="In allen Akten suchen"
            aria-label="In allen Akten suchen"
          />
        </form>
      </div>

      <div className="akten-raster">
        <nav className="akten-baum" aria-label="Ordner">
          <button
            type="button"
            className="akten-ordner"
            data-aktiv={ordner === "" && !treffer ? "ja" : undefined}
            onClick={() => { setOrdner(""); setTreffer(null); }}
          >
            <span>Alle Ordner</span>
            <span className="zaehler">{baum?.gesamt ?? ""}</span>
          </button>
          {baum && <Zweig knoten={baum} tiefe={0} aktiv={ordner} waehle={(p) => { setOrdner(p); setTreffer(null); }} />}
        </nav>

        <section className="akten-inhalt">
          <div className="akten-pfad">
            {treffer ? (
              <span>
                {treffer.length} Treffer für „{suche}“ ·{" "}
                <button type="button" className="textknopf" onClick={() => { setTreffer(null); setSuche(""); }}>
                  Suche beenden
                </button>
              </span>
            ) : (
              <span>
                <button type="button" className="textknopf" onClick={() => setOrdner("")}>
                  {bereich === "allgemein" ? "Allgemein" : objekte.find((o) => o.id === bereich)?.name}
                </button>
                {krumen.map((k, i) => (
                  <span key={i}>
                    {" › "}
                    <button type="button" className="textknopf" onClick={() => setOrdner(krumen.slice(0, i + 1).join("/"))}>
                      {k}
                    </button>
                  </span>
                ))}
              </span>
            )}
            {darfSchreiben && !treffer && (
              <span className="knopfreihe">
                <button type="button" data-art="still" onClick={neuerOrdner}>Neuer Ordner</button>
                <button type="button" data-art="still" onClick={() => ordnerwahl.current?.click()}>Ordner hochladen</button>
                <button type="button" onClick={() => dateien.current?.click()}>Dateien hochladen</button>
                <input ref={dateien} type="file" multiple hidden onChange={(e) => hochladen(e.target.files, false)} />
                <input
                  ref={ordnerwahl}
                  type="file"
                  multiple
                  hidden
                  onChange={(e) => hochladen(e.target.files, true)}
                  {...({ webkitdirectory: "", directory: "" } as Record<string, string>)}
                />
              </span>
            )}
          </div>

          {fortschritt && (
            <div className="meldung" data-art="info">
              <strong>Wird hochgeladen</strong>
              {fortschritt.fertig} von {fortschritt.gesamt} Dateien
              <progress value={fortschritt.fertig} max={fortschritt.gesamt} />
            </div>
          )}
          {meldung && (
            <p className="rueckmeldung" data-art={meldung.art}>
              {meldung.text}
            </p>
          )}

          {liste.length === 0 ? (
            <div className="leer">
              <strong>{laedt ? "Wird geladen …" : treffer ? "Nichts gefunden" : "Dieser Ordner ist leer"}</strong>
              {!laedt && !treffer && darfSchreiben && "Dateien hierher hochladen oder einen ganzen Ordner aus iCloud übernehmen."}
            </div>
          ) : (
            <div className="register">
              {liste.map((d) => (
                <div className="posten akten-dok" key={d.id}>
                  <span className="nummer">{ART_TEXT[d.art] ?? "Dok"}</span>
                  <span className="betreff">
                    <a href={dokumentUrl(d.id)} target="_blank" rel="noreferrer">
                      {d.bezeichnung || d.dateiname}
                    </a>
                    <span className="unterzeile">
                      {/* Ein versandter Brief: Absender sind wir selbst -- das
                          sagt nichts. Wichtig ist, wo er steht (bei der Post,
                          zugestellt) und bei welchem Mieter. */}
                      {[
                        d.quelle === "postausgang"
                          ? `Postausgang${d.brief_status ? `: ${BRIEF_STATUS_TEXT[d.brief_status] ?? d.brief_status}` : ""}`
                          : d.absender,
                        treffer ? `${d.objekt ?? "Allgemein"} › ${d.ordner || "–"}` : null,
                        groesse(d.groesse_bytes),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                      {d.quelle === "postausgang" && d.mietverhaeltnis_id && (
                        <>
                          {" · "}
                          <a href={`/mietverhaeltnis/${d.mietverhaeltnis_id}`}>Mieter</a>
                        </>
                      )}
                      {d.vorgang_id && (
                        <>
                          {" · "}
                          <a href={`/vorgang/${d.vorgang_id}`}>Vorgang</a>
                        </>
                      )}
                    </span>
                    {bearbeite === d.id && darfSchreiben && (
                      <Bearbeiten
                        dok={d}
                        objekte={objekte}
                        ordnerListe={ordnerListe}
                        bereich={d.objekt_id ?? "allgemein"}
                        speichere={(a) => aendere(d.id, a)}
                        loesche={() => loesche(d.id)}
                        abbrechen={() => setBearbeite(null)}
                      />
                    )}
                  </span>
                  <span className="zeit">
                    {datumKurz(d.dokumentdatum ?? d.angelegt_am)}
                    {darfSchreiben && bearbeite !== d.id && (
                      <button type="button" className="textknopf" onClick={() => setBearbeite(d.id)}>
                        Ändern
                      </button>
                    )}
                  </span>
                </div>
              ))}
            </div>
          )}
          <datalist id="akten-ordner">
            {ordnerListe.map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
        </section>
      </div>
    </div>
  );
}

function Zweig({
  knoten,
  tiefe,
  aktiv,
  waehle,
}: {
  knoten: Knoten;
  tiefe: number;
  aktiv: string;
  waehle: (pfad: string) => void;
}) {
  return (
    <ul className="akten-zweig">
      {knoten.kinder.map((k) => {
        const offen = aktiv === k.pfad || aktiv.startsWith(k.pfad + "/");
        return (
          <li key={k.pfad}>
            <button
              type="button"
              className="akten-ordner"
              style={{ paddingLeft: `${0.5 + tiefe * 0.875}rem` }}
              data-aktiv={aktiv === k.pfad ? "ja" : undefined}
              data-leer={k.gesamt === 0 ? "ja" : undefined}
              onClick={() => waehle(k.pfad)}
            >
              <span>{k.name}</span>
              <span className="zaehler">{k.gesamt || ""}</span>
            </button>
            {offen && k.kinder.length > 0 && <Zweig knoten={k} tiefe={tiefe + 1} aktiv={aktiv} waehle={waehle} />}
          </li>
        );
      })}
    </ul>
  );
}

function Bearbeiten({
  dok,
  objekte,
  ordnerListe,
  bereich,
  speichere,
  loesche,
  abbrechen,
}: {
  dok: Dok;
  objekte: Objekt[];
  ordnerListe: string[];
  bereich: string;
  speichere: (a: Record<string, string>) => void;
  loesche: () => void;
  abbrechen: () => void;
}) {
  const [bezeichnung, setBezeichnung] = useState(dok.bezeichnung ?? "");
  const [ziel, setZiel] = useState(bereich);
  const [ordner, setOrdner] = useState(dok.ordner);
  const [art, setArt] = useState(dok.art);
  const [sicher, setSicher] = useState(false);
  return (
    <span className="akten-bearbeiten">
      <span className="feldraster">
        <label>
          Bezeichnung
          <input className="feld" value={bezeichnung} placeholder={dok.dateiname} onChange={(e) => setBezeichnung(e.target.value)} />
        </label>
        <label>
          Art
          <select className="feld" value={art} onChange={(e) => setArt(e.target.value)}>
            {ARTEN.map((a) => (
              <option key={a.wert} value={a.wert}>{a.label}</option>
            ))}
          </select>
        </label>
        <label>
          Bereich
          <select className="feld" value={ziel} onChange={(e) => setZiel(e.target.value)}>
            <option value="allgemein">Allgemein</option>
            {objekte.map((o) => (
              <option key={o.id} value={o.id}>{o.name}</option>
            ))}
          </select>
        </label>
        <label>
          Ordner
          <input className="feld" list="akten-ordner" value={ordner} onChange={(e) => setOrdner(e.target.value)} />
        </label>
      </span>
      <span className="knopfreihe">
        <button type="button" onClick={() => speichere({ bezeichnung, art, bereich: ziel, ordner })}>Speichern</button>
        <button type="button" data-art="still" onClick={abbrechen}>Abbrechen</button>
        {ordnerListe.length >= 0 && (
          sicher ? (
            <button type="button" data-art="gefahr" onClick={loesche}>Endgültig löschen</button>
          ) : (
            <button type="button" data-art="still" onClick={() => setSicher(true)}>Löschen …</button>
          )
        )}
      </span>
    </span>
  );
}
