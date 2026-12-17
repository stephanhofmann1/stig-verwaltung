"use client";

import { useState } from "react";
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

  return (
    <>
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
