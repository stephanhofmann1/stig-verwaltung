"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

export interface HausinfoZeile {
  id: string;
  titel: string;
  titel_en: string | null;
  einheiten: string[] | null;
}
export interface HausEinheit {
  id: string;
  name: string;
  /** Zimmer einer WG -- steht eingeklappt, meist genügt die WG. */
  zimmer: boolean;
}

interface Formular {
  id: string | null;
  titel: string;
  titel_en: string;
  text: string;
  text_en: string;
  einheiten: string[];
}
const LEER: Formular = { id: null, titel: "", titel_en: "", text: "", text_en: "", einheiten: [] };

/**
 * WLAN, Türcodes, Müll, Notfall: was die Mieter dieses Hauses wissen sollen.
 *
 * Der Text wird erst beim Bearbeiten geholt. In der Liste stehen nur die
 * Überschriften, damit Codes nicht beim Vorbeigehen lesbar sind.
 */
export function HausinfoPflege({
  objektId,
  infos,
  einheiten,
}: {
  objektId: string;
  infos: HausinfoZeile[];
  einheiten: HausEinheit[];
}) {
  const router = useRouter();
  const [f, setF] = useState<Formular | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState("");
  const [frage, setFrage] = useState(false);

  async function ruf(methode: string, koerper?: object, such = ""): Promise<Record<string, string> | null> {
    setLaeuft(true);
    setFehler("");
    const r = await fetch(`/api/hausinfo${such}`, {
      method: methode,
      ...(koerper ? { headers: { "content-type": "application/json" }, body: JSON.stringify(koerper) } : {}),
    }).catch(() => null);
    const d = (await r?.json().catch(() => null)) as Record<string, string> | null;
    setLaeuft(false);
    if (!r?.ok) {
      setFehler(d?.fehler ?? "Nicht gespeichert. Bitte noch einmal versuchen.");
      return null;
    }
    return d ?? {};
  }

  async function bearbeite(i: HausinfoZeile) {
    setFrage(false);
    const d = await ruf("GET", undefined, `?id=${i.id}`);
    if (d) {
      setF({
        id: i.id, titel: i.titel, titel_en: i.titel_en ?? "",
        text: d.text ?? "", text_en: d.text_en ?? "", einheiten: i.einheiten ?? [],
      });
    }
  }

  async function fertig(d: object | null) {
    if (!d) return;
    setF(null);
    setFrage(false);
    router.refresh();
  }

  const name = (id: string) => einheiten.find((e) => e.id === id)?.name ?? "entfernte Einheit";
  const feld = (k: "titel" | "titel_en" | "text" | "text_en") => ({
    value: f![k],
    onChange: (e: { target: { value: string } }) => setF({ ...f!, [k]: e.target.value }),
  });

  const haken = (liste: HausEinheit[]) => (
    <div className="hakenraster">
      {liste.map((e) => (
        <label className="haken" key={e.id}>
          <input
            type="checkbox"
            checked={f!.einheiten.includes(e.id)}
            onChange={(x) =>
              setF({
                ...f!,
                einheiten: x.target.checked ? [...f!.einheiten, e.id] : f!.einheiten.filter((y) => y !== e.id),
              })
            }
          />
          {e.name}
        </label>
      ))}
    </div>
  );

  const uebernahme = useUebernahme(einheiten);

  return (
    <>
      {uebernahme.eintraege && (
        <div className="einladung-fertig" role="status">
          <p>
            <strong>Aus der alten Website: {uebernahme.eintraege.length} Einträge mit Codes und WLAN</strong><br />
            {uebernahme.eintraege.map((e) => `${e.titel} (${e.einheitName ?? "Wohnung nicht gefunden: " + e.einheit})`).join(", ")}
          </p>
          {uebernahme.fertig ? (
            <p>{uebernahme.fertig}</p>
          ) : (
            <div className="knopfreihe">
              <button type="button" disabled={uebernahme.laeuft} onClick={uebernahme.speichern}>
                {uebernahme.laeuft ? "Wird gespeichert …" : "Alle übernehmen"}
              </button>
              <button type="button" data-art="still" onClick={uebernahme.verwerfen}>Verwerfen</button>
            </div>
          )}
        </div>
      )}
      {infos.length > 0 && (
        <div className="register">
          {infos.map((i) => (
            <div className="posten" data-still="ja" key={i.id}>
              <span className="nummer">Info</span>
              <span className="betreff">{i.titel}</span>
              <span className="zeit">
                <button type="button" data-art="still" className="knopf-klein" disabled={laeuft} onClick={() => bearbeite(i)}>
                  Bearbeiten
                </button>
              </span>
              <span className="unterzeile">
                <span>{i.einheiten ? i.einheiten.map(name).join(", ") : "alle Mieter im Haus"}</span>
                {!i.titel_en && <span>ohne Englisch</span>}
              </span>
            </div>
          ))}
        </div>
      )}

      {!f ? (
        <div className="knopfreihe">
          <button type="button" data-art="still" onClick={() => setF(LEER)}>Hausinfo hinzufügen</button>
        </div>
      ) : (
        <form
          className="hausinfo-formular"
          onSubmit={async (e) => {
            e.preventDefault();
            await fertig(await ruf("POST", { ...f, objekt_id: objektId }));
          }}
        >
          <div className="feldreihe">
            <label>Titel<input className="feld" required maxLength={80} placeholder="z. B. Türcodes" {...feld("titel")} /></label>
            <label>Titel auf Englisch<input className="feld" maxLength={80} placeholder="e.g. Door codes" {...feld("titel_en")} /></label>
            <label>Text<textarea className="feld" required rows={5} maxLength={4000} {...feld("text")} /></label>
            <label>Text auf Englisch<textarea className="feld" rows={5} maxLength={4000} {...feld("text_en")} /></label>
          </div>
          <fieldset>
            <legend>Wer sieht das? Ohne Auswahl alle Mieter im Haus.</legend>
            {haken(einheiten.filter((e) => !e.zimmer))}
            {einheiten.some((e) => e.zimmer) && (
              <details open={einheiten.some((e) => e.zimmer && f.einheiten.includes(e.id)) || undefined}>
                <summary>Nur einzelne Zimmer</summary>
                <p className="hinweis">Ein Haken an der WG gilt schon für alle ihre Zimmer.</p>
                {haken(einheiten.filter((e) => e.zimmer))}
              </details>
            )}
          </fieldset>
          <div className="knopfreihe">
            <button type="submit" disabled={laeuft}>Speichern</button>
            <button type="button" data-art="still" onClick={() => setF(null)}>Abbrechen</button>
            {f.id &&
              (frage ? (
                <button
                  type="button"
                  data-art="gefahr"
                  disabled={laeuft}
                  onClick={async () => fertig(await ruf("DELETE", { id: f.id }))}
                >
                  Ja, löschen
                </button>
              ) : (
                <button type="button" data-art="still" onClick={() => setFrage(true)}>Löschen</button>
              ))}
          </div>
        </form>
      )}
      {fehler && <p className="rueckmeldung" data-art="fehler" role="alert">{fehler}</p>}
    </>
  );
}

/** Woher die Übernahme kommen darf: nur die Verwaltung der alten Website. */
const ALTE_WEBSITE = "https://westanlage9.vercel.app";

interface Uebernahmeeintrag {
  einheit: string;
  einheitName?: string;
  einheitId?: string;
  titel: string;
  titel_en: string;
  text: string;
  text_en: string;
}

/**
 * Codes und WLAN aus der alten Website (westanlage9.vercel.app/verwaltung).
 *
 * Die Verwaltung dort öffnet diese Seite und schickt die Einträge per
 * postMessage, nachdem diese Seite "bereit" gemeldet hat. So stehen die Codes
 * weder in einer Adresse noch im Verlauf, und niemand muss sie abtippen.
 * Gespeichert wird erst mit "Alle übernehmen".
 */
function useUebernahme(einheiten: HausEinheit[]) {
  const router = useRouter();
  const [eintraege, setEintraege] = useState<Uebernahmeeintrag[] | null>(null);
  const [laeuft, setLaeuft] = useState(false);
  const [fertig, setFertig] = useState("");

  useEffect(() => {
    if (!window.opener) return;
    const nimm = (e: MessageEvent) => {
      if (e.origin !== ALTE_WEBSITE || e.data?.art !== "hausinfo-uebernahme" || !Array.isArray(e.data.eintraege)) return;
      const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
      setEintraege(
        (e.data.eintraege as Uebernahmeeintrag[]).slice(0, 20).map((x) => {
          const treffer = einheiten.find((h) => !h.zimmer && norm(h.name) === norm(String(x.einheit)));
          return {
            einheit: String(x.einheit), einheitName: treffer?.name, einheitId: treffer?.id,
            titel: String(x.titel).slice(0, 80), titel_en: String(x.titel_en ?? "").slice(0, 80),
            text: String(x.text).slice(0, 4000), text_en: String(x.text_en ?? "").slice(0, 4000),
          };
        }),
      );
      setFertig("");
    };
    window.addEventListener("message", nimm);
    window.opener.postMessage({ art: "hausinfo-bereit" }, ALTE_WEBSITE);
    return () => window.removeEventListener("message", nimm);
  }, [einheiten]);

  async function speichern() {
    if (!eintraege) return;
    setLaeuft(true);
    const objekt = window.location.pathname.split("/")[2];
    let ok = 0;
    const fehlt: string[] = [];
    for (const e of eintraege) {
      if (!e.einheitId) { fehlt.push(e.einheit); continue; }
      const r = await fetch("/api/hausinfo", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ objekt_id: objekt, titel: e.titel, titel_en: e.titel_en, text: e.text, text_en: e.text_en, einheiten: [e.einheitId] }),
      }).catch(() => null);
      if (r?.ok) ok++;
      else fehlt.push(e.einheit);
    }
    setLaeuft(false);
    setFertig(`${ok} übernommen.${fehlt.length ? ` Nicht übernommen: ${fehlt.join(", ")}.` : ""}`);
    router.refresh();
  }

  return { eintraege, laeuft, fertig, speichern, verwerfen: () => setEintraege(null) };
}
