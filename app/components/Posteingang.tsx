"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { dokumentUrl } from "./DokumentArten";

/**
 * Der Posteingang (lib/posteingang.ts) im Browser.
 *
 * Oben: einreichen -- eine Datei, oder fotografieren (mehrere Seiten
 * werden ein Brief). Darunter je Brief, was die KI gelesen hat, und ihre
 * Vorschläge mit Ja und Nein. Ein Vorschlag lässt sich vor dem Ja ändern;
 * dann gilt das Geänderte.
 *
 * Die Texte der Handlungen stehen hier noch einmal (HANDLUNG_LABEL), weil
 * lib/posteingang.ts node-Module einbindet und nicht in den Browser darf.
 */

type Wert = string | number | null;

interface Handlung {
  id: string;
  art: "ablegen" | "frist" | "antwort" | "beleg" | "weiterleiten" | "erledigen";
  titel: string;
  begruendung: string | null;
  parameter: Record<string, Wert>;
  status: string;
  automatisch: boolean;
  ergebnis: string | null;
}

export interface Brief {
  id: string;
  status: string;
  kanal: string;
  fehler: string | null;
  auswertung: {
    art?: string;
    absender?: string;
    datum?: string | null;
    betreff?: string;
    zusammenfassung?: string;
    betrag?: number | null;
    frist?: string | null;
    frist_grund?: string;
    heikel?: boolean;
    heikel_grund?: string;
    aktenzeichen?: string;
  } | null;
  vorgang_id: string | null;
  vorgang_nummer: string | null;
  dokument_id: string;
  dateiname: string;
  ordner: string;
  objekt: string | null;
  eingegangen_am: string;
  handlungen: Handlung[];
}

const FELDER: Record<Handlung["art"], Array<{ name: string; label: string; typ?: "date" | "number" | "textarea" | "email" }>> = {
  ablegen: [
    { name: "ordner", label: "Ordner" },
    { name: "bezeichnung", label: "Bezeichnung" },
  ],
  frist: [
    { name: "datum", label: "Datum", typ: "date" },
    { name: "was", label: "Was" },
  ],
  antwort: [
    { name: "an_name", label: "An" },
    { name: "an_email", label: "Mailadresse", typ: "email" },
    { name: "betreff", label: "Betreff" },
    { name: "text", label: "Text", typ: "textarea" },
  ],
  beleg: [
    { name: "aussteller", label: "Aussteller" },
    { name: "betrag", label: "Betrag (€)", typ: "number" },
    { name: "belegdatum", label: "Rechnungsdatum", typ: "date" },
    { name: "belegnummer", label: "Rechnungsnummer" },
    { name: "faellig_am", label: "Fällig am", typ: "date" },
  ],
  weiterleiten: [
    { name: "an_name", label: "An" },
    { name: "an_email", label: "Mailadresse", typ: "email" },
    { name: "nachricht", label: "Begleittext", typ: "textarea" },
  ],
  erledigen: [{ name: "grund", label: "Grund" }],
};

function datum(iso: string | null | undefined): string {
  if (!iso) return "";
  const t = iso.slice(0, 10).split("-");
  return t.length === 3 ? `${t[2]}.${t[1]}.${t[0]}` : iso;
}

const euro = (n: number) => new Intl.NumberFormat("de-DE", { style: "currency", currency: "EUR" }).format(n);

export function Posteingang({
  offen,
  erledigt,
  darfSchreiben,
}: {
  offen: Brief[];
  erledigt: Brief[];
  darfSchreiben: boolean;
}) {
  const router = useRouter();
  const datei = useRef<HTMLInputElement>(null);
  const kamera = useRef<HTMLInputElement>(null);
  const [fotos, setFotos] = useState<File[]>([]);
  const [laeuft, setLaeuft] = useState(false);
  const [meldung, setMeldung] = useState<{ art: "gut" | "fehler"; text: string } | null>(null);

  async function einreichen(dateien: File[], kanal: "upload" | "kamera") {
    if (dateien.length === 0) return;
    setLaeuft(true);
    setMeldung(null);
    const form = new FormData();
    form.set("kanal", kanal);
    dateien.forEach((d) => form.append("datei", d));
    const r = await fetch("/api/posteingang", { method: "POST", body: form });
    const d = await r.json().catch(() => null);
    setLaeuft(false);
    setFotos([]);
    if (datei.current) datei.current.value = "";
    if (kamera.current) kamera.current.value = "";
    if (!r.ok || !d?.ok) {
      setMeldung({ art: "fehler", text: d?.fehler ?? `Fehler ${r.status}` });
      return;
    }
    if (d.doppelt) setMeldung({ art: "gut", text: "Diesen Brief gibt es schon -- er steht unten." });
    else if (d.auswertung && !d.auswertung.ok)
      setMeldung({ art: "fehler", text: `Abgelegt, aber nicht ausgewertet: ${d.auswertung.fehler}` });
    else
      setMeldung({
        art: "gut",
        text: d.auswertung?.selbst
          ? `Gelesen. ${d.auswertung.selbst} Schritt(e) liefen selbsttätig.`
          : "Gelesen. Die Vorschläge stehen unten.",
      });
    router.refresh();
  }

  return (
    <>
      {darfSchreiben && (
        <div className="karte post-einreichen">
          <div className="knopfreihe">
            <button type="button" onClick={() => datei.current?.click()} disabled={laeuft}>
              Brief hochladen
            </button>
            <button type="button" data-art="still" onClick={() => kamera.current?.click()} disabled={laeuft}>
              {fotos.length ? "Weitere Seite fotografieren" : "Fotografieren"}
            </button>
            {fotos.length > 0 && (
              <>
                <button type="button" onClick={() => einreichen(fotos, "kamera")} disabled={laeuft}>
                  {fotos.length === 1 ? "Eine Seite einreichen" : `${fotos.length} Seiten als einen Brief einreichen`}
                </button>
                <button type="button" data-art="still" onClick={() => setFotos([])} disabled={laeuft}>
                  Verwerfen
                </button>
              </>
            )}
            <input
              ref={datei}
              type="file"
              hidden
              accept="application/pdf,image/jpeg,image/png,.pdf,.jpg,.jpeg,.png"
              onChange={(e) => einreichen(Array.from(e.target.files ?? []), "upload")}
            />
            <input
              ref={kamera}
              type="file"
              hidden
              accept="image/jpeg,image/png"
              capture="environment"
              onChange={(e) => {
                const neu = Array.from(e.target.files ?? []);
                setFotos((f) => [...f, ...neu]);
                if (kamera.current) kamera.current.value = "";
              }}
            />
          </div>
          <p className="hinweis">
            Oder per Mail an post@ weiterleiten -- von einer Adresse, die unter Einstellungen freigegeben ist.
          </p>
          {laeuft && (
            <p className="rueckmeldung" data-art="info">
              Die KI liest den Brief … das dauert bei Scans bis zu einer Minute.
            </p>
          )}
          {meldung && (
            <p className="rueckmeldung" data-art={meldung.art}>
              {meldung.text}
            </p>
          )}
        </div>
      )}

      {offen.length === 0 ? (
        <div className="leer abschnitt">
          <strong>Nichts zu entscheiden</strong>
          Neue Briefe erscheinen hier mit den Vorschlägen der KI.
        </div>
      ) : (
        <div className="post-liste abschnitt">
          {offen.map((b) => (
            <BriefKarte key={b.id} brief={b} darfSchreiben={darfSchreiben} />
          ))}
        </div>
      )}

      {erledigt.length > 0 && (
        <details className="abschnitt">
          <summary>Erledigt ({erledigt.length})</summary>
          <div className="post-liste">
            {erledigt.map((b) => (
              <BriefKarte key={b.id} brief={b} darfSchreiben={false} />
            ))}
          </div>
        </details>
      )}
    </>
  );
}

function BriefKarte({ brief, darfSchreiben }: { brief: Brief; darfSchreiben: boolean }) {
  const router = useRouter();
  const a = brief.auswertung;
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState("");

  async function aktion(aktion: "auswerten" | "verwerfen") {
    setLaeuft(true);
    setFehler("");
    const r = await fetch(`/api/posteingang/${brief.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ aktion }),
    });
    const d = await r.json().catch(() => null);
    setLaeuft(false);
    if (!r.ok) setFehler(d?.fehler ?? `Fehler ${r.status}`);
    router.refresh();
  }

  return (
    <article className="post-brief" data-heikel={a?.heikel ? "ja" : undefined}>
      <header className="post-kopf">
        <div>
          <h3>{a?.betreff || brief.dateiname}</h3>
          <p className="hinweis">
            {[a?.absender, a?.datum ? `vom ${datum(a.datum)}` : null, brief.objekt, `eingegangen ${datum(brief.eingegangen_am)}`]
              .filter(Boolean)
              .join(" · ")}
          </p>
        </div>
        <div className="post-marken">
          {a?.heikel && <span className="marker" data-art="heikel">Heikel</span>}
          {brief.status === "fehler" && <span className="marker" data-art="fehl">Nicht gelesen</span>}
          {brief.status === "verworfen" && <span className="marker">Verworfen</span>}
        </div>
      </header>

      {a?.zusammenfassung && <p className="post-zusammenfassung">{a.zusammenfassung}</p>}
      {(a?.betrag || a?.frist || a?.aktenzeichen) && (
        <p className="hinweis">
          {[
            a?.betrag ? `Betrag ${euro(a.betrag)}` : null,
            a?.frist ? `Frist ${datum(a.frist)}${a.frist_grund ? ` (${a.frist_grund})` : ""}` : null,
            a?.aktenzeichen ? `Az. ${a.aktenzeichen}` : null,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      )}
      {a?.heikel && (
        <p className="hinweis">
          {a.heikel_grund || "Heikel"} -- hier läuft nichts selbsttätig, und die KI schreibt keine Antwort vor.
        </p>
      )}
      {brief.fehler && <p className="rueckmeldung" data-art="fehler">{brief.fehler}</p>}

      {brief.handlungen.length > 0 && (
        <ol className="post-handlungen">
          {brief.handlungen.map((h) => (
            <HandlungZeile key={h.id} h={h} darfSchreiben={darfSchreiben} />
          ))}
        </ol>
      )}

      <footer className="knopfreihe post-fuss">
        <a className="verweis" href={dokumentUrl(brief.dokument_id)} target="_blank" rel="noreferrer">
          Brief ansehen
        </a>
        {brief.vorgang_id && (
          <a className="verweis" href={`/vorgang/${brief.vorgang_id}`}>
            Vorgang {brief.vorgang_nummer ? String(brief.vorgang_nummer).padStart(4, "0") : ""}
          </a>
        )}
        {darfSchreiben && (brief.status === "neu" || brief.status === "fehler" || brief.status === "ausgewertet") && (
          <>
            <button type="button" data-art="still" disabled={laeuft} onClick={() => aktion("auswerten")}>
              {laeuft ? "Liest …" : "Neu auswerten"}
            </button>
            <button type="button" data-art="still" disabled={laeuft} onClick={() => aktion("verwerfen")}>
              Verwerfen
            </button>
          </>
        )}
        {fehler && <span className="rueckmeldung" data-art="fehler">{fehler}</span>}
      </footer>
    </article>
  );
}

function zusammenfassung(h: Handlung): string {
  const p = h.parameter;
  switch (h.art) {
    case "ablegen":
      return `Ordner: ${p.ordner ?? "–"}${p.bezeichnung ? ` · „${p.bezeichnung}“` : ""}`;
    case "frist":
      return `${datum(String(p.datum ?? ""))} · ${p.was ?? ""}`;
    case "antwort":
      return `An ${p.an_name ?? p.an_email ?? "–"} · ${p.betreff ?? ""}`;
    case "beleg":
      return `${p.aussteller ?? "–"} · ${typeof p.betrag === "number" ? euro(p.betrag) : p.betrag ?? ""}${p.faellig_am ? ` · fällig ${datum(String(p.faellig_am))}` : ""}`;
    case "weiterleiten":
      return `An ${p.an_name ? `${p.an_name} ` : ""}<${p.an_email}>`;
    case "erledigen":
      return String(p.grund ?? "");
  }
}

function HandlungZeile({ h, darfSchreiben }: { h: Handlung; darfSchreiben: boolean }) {
  const router = useRouter();
  const [aendern, setAendern] = useState(false);
  const [werte, setWerte] = useState<Record<string, Wert>>(h.parameter);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState("");

  async function entscheide(ja: boolean) {
    setLaeuft(true);
    setFehler("");
    const r = await fetch(`/api/handlung/${h.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ ja, parameter: ja && aendern ? werte : undefined }),
    });
    const d = await r.json().catch(() => null);
    setLaeuft(false);
    if (!r.ok || !d?.ok) {
      setFehler(d?.fehler ?? `Fehler ${r.status}`);
      return;
    }
    router.refresh();
  }

  const entschieden = h.status !== "vorgeschlagen";
  return (
    <li className="post-handlung" data-status={h.status}>
      <div className="post-handlung-text">
        <strong>{h.titel}</strong>
        <span className="hinweis">{zusammenfassung(h)}</span>
        {h.begruendung && !entschieden && <span className="hinweis">{h.begruendung}</span>}
        {h.art === "antwort" && !aendern && !entschieden && h.parameter.text && (
          <details>
            <summary>Text ansehen</summary>
            <pre className="post-text">{String(h.parameter.text)}</pre>
          </details>
        )}
        {entschieden && (
          <span className="hinweis">
            {h.status === "abgelehnt" ? "Abgelehnt." : h.ergebnis}
            {h.automatisch ? " (selbsttätig)" : ""}
          </span>
        )}
      </div>

      {aendern && !entschieden && (
        <div className="feldraster post-felder">
          {FELDER[h.art].map((f) => (
            <label key={f.name} className={f.typ === "textarea" ? "post-breit" : undefined}>
              {f.label}
              {f.typ === "textarea" ? (
                <textarea
                  className="feld"
                  rows={8}
                  value={String(werte[f.name] ?? "")}
                  onChange={(e) => setWerte({ ...werte, [f.name]: e.target.value })}
                />
              ) : (
                <input
                  className="feld"
                  type={f.typ ?? "text"}
                  step={f.typ === "number" ? "0.01" : undefined}
                  value={String(werte[f.name] ?? "")}
                  onChange={(e) =>
                    setWerte({
                      ...werte,
                      [f.name]: f.typ === "number" ? (e.target.value === "" ? null : Number(e.target.value)) : e.target.value,
                    })
                  }
                />
              )}
            </label>
          ))}
        </div>
      )}

      {darfSchreiben && !entschieden && (
        <div className="knopfreihe">
          <button type="button" disabled={laeuft} onClick={() => entscheide(true)}>
            {aendern ? "So ausführen" : "Ja"}
          </button>
          <button type="button" data-art="still" disabled={laeuft} onClick={() => entscheide(false)}>
            Nein
          </button>
          {!aendern && (
            <button type="button" className="textknopf" onClick={() => setAendern(true)}>
              Ändern
            </button>
          )}
          {fehler && <span className="rueckmeldung" data-art="fehler">{fehler}</span>}
        </div>
      )}
      {entschieden && (
        <span className="marker" data-art={h.status === "ausgefuehrt" ? "gut" : h.status === "fehler" ? "fehl" : undefined}>
          {h.status === "ausgefuehrt" ? "Erledigt" : h.status === "fehler" ? "Fehler" : "Nein"}
        </span>
      )}
    </li>
  );
}
