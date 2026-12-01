"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import {
  HEIKLE_KATEGORIEN,
  KATEGORIE_LABEL,
  STATUS_LABEL,
  type Kategorie,
  type VorgangStatus,
} from "@/lib/typen";
import {
  BEGRUENDUNG_MINDESTLAENGE,
  OHNE_ANTWORT_MINDESTLAENGE,
  erlaubteStatus,
  type Wunsch,
} from "@/lib/vorgangstatus";
import { ZeichenFunkeln } from "@/components/Zeichen";

/**
 * Die Bedienung der Vorgangsakte -- an der Stelle, an der man sie sucht.
 *
 * NEU GEORDNET AM 01.12.2026
 *
 * Vorher stand alles in einem Block unter dem Verlauf (VorgangSchalter):
 * Status, Kategorie, "Hier nicht antworten" und die Sperre, jeweils mit
 * Ueberschrift und Erklaerungsabsatz. Bei einem Verlauf von fuenf Mails
 * lag dieser Block 9.000 Pixel unter dem Titel -- "Erledigt" war die
 * Handlung, die man am haeufigsten braucht, und die, die man am
 * laengsten suchen musste.
 *
 * Jetzt:
 *   - Der Status ist ein Segmentschalter im Kopf der Akte, gleich neben
 *     dem Titel. Er zeigt, wo der Vorgang steht, und aendert es mit
 *     einem Klick.
 *   - Kategorie, Sperre und "ohne Antwort schliessen" stehen rechts in
 *     den Angaben (auf dem Telefon darunter), jeweils in der Zeile, die
 *     sie betreffen.
 *
 * Unveraendert -- und das ist Absicht:
 *   - Welche Wechsel erlaubt sind, sagt erlaubteStatus() aus
 *     lib/vorgangstatus.ts. Hier wird die Regel nicht nachgebaut.
 *   - Kein window.confirm. Was eine Begruendung braucht (Sperre aufheben,
 *     ohne Antwort schliessen), bekommt einen zweiten Schritt in der Seite.
 *   - Der Browser schickt nur, was sich aendern soll. Was gilt, liest die
 *     Schnittstelle (PATCH /api/vorgang/[id]) selbst und sperrt die Zeile.
 */

type Meldung = { art: "gut" | "warn" | "fehler"; text: string };

/** Ein PATCH an den Vorgang, danach die Seite neu vom Server. */
function useAenderung(id: string) {
  const router = useRouter();
  const [laeuft, start] = useTransition();
  const [busy, setBusy] = useState(false);
  const [meldung, setMeldung] = useState<Meldung | null>(null);

  // Eine Bestaetigung ist eine Quittung, kein Zustand: Nach ein paar
  // Sekunden verschwindet sie, sonst steht "Umgebucht" noch neben der
  // naechsten Handlung. Fehler bleiben stehen, bis man es erneut versucht.
  useEffect(() => {
    if (meldung?.art !== "gut") return;
    const t = setTimeout(() => setMeldung(null), 4000);
    return () => clearTimeout(t);
  }, [meldung]);

  async function schicke(
    wunsch: Wunsch & {
      entwurf_nachziehen?: boolean;
      zuordnung?: { objekt_id: string | null; einheit_id: string | null };
    },
    erfolg: string | null,
  ): Promise<{ ok: boolean; daten?: Record<string, unknown> }> {
    setBusy(true);
    setMeldung(null);
    try {
      const r = await fetch(`/api/vorgang/${id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(wunsch),
      });
      const d = (await r.json().catch(() => ({}))) as {
        ok?: boolean;
        fehler?: string;
      } & Record<string, unknown>;
      if (!r.ok || !d.ok) {
        setMeldung({ art: "fehler", text: d.fehler ?? "Das hat nicht geklappt." });
        return { ok: false };
      }
      if (erfolg) setMeldung({ art: "gut", text: erfolg });
      // Kopf, Lagezeile, Angaben und die Liste der Änderungen stehen in
      // der Serverseite. Ohne refresh bewegte sich nur der Knopf hier.
      start(() => router.refresh());
      return { ok: true, daten: d };
    } catch (e) {
      setMeldung({ art: "fehler", text: (e as Error).message });
      return { ok: false };
    } finally {
      setBusy(false);
    }
  }

  return { schicke, blockiert: busy || laeuft, meldung, setMeldung };
}

function Rueckmeldung({ m }: { m: Meldung | null }) {
  if (!m) return null;
  return (
    <p className="rueckmeldung steuer-meldung" data-art={m.art === "warn" ? "warn" : m.art} role="status">
      {m.text}
    </p>
  );
}

// ---------------------------------------------------------------------------
// Status: der Segmentschalter im Kopf
// ---------------------------------------------------------------------------

const STATUS_FOLGE: VorgangStatus[] = ["offen", "wartet", "erledigt"];

export function StatusWahl({ id, status }: { id: string; status: VorgangStatus }) {
  const { schicke, blockiert, meldung } = useAenderung(id);
  const erlaubt = erlaubteStatus(status);

  return (
    <div className="statuswahl">
      <div className="segmente" role="radiogroup" aria-label="Status des Vorgangs">
        {STATUS_FOLGE.map((s) => {
          const aktiv = s === status;
          const moeglich = aktiv || erlaubt.includes(s);
          return (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={aktiv}
              data-aktiv={aktiv ? "ja" : undefined}
              data-ziel={s}
              disabled={blockiert || !moeglich}
              title={
                moeglich
                  ? undefined
                  : "Ein erledigter Vorgang wartet nicht – erst wieder öffnen."
              }
              onClick={() => {
                if (!aktiv) void schicke({ status: s }, null);
              }}
            >
              {STATUS_LABEL[s]}
            </button>
          );
        })}
      </div>
      <Rueckmeldung m={meldung} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Kategorie
// ---------------------------------------------------------------------------

const KATEGORIEN = Object.keys(KATEGORIE_LABEL) as Kategorie[];

export function KategorieWahl({
  id,
  kategorie,
  heikel,
}: {
  id: string;
  kategorie: Kategorie;
  heikel: boolean;
}) {
  const { schicke, blockiert, meldung, setMeldung } = useAenderung(id);
  const [wahl, setWahl] = useState<Kategorie>(kategorie);
  const [grund, setGrund] = useState("");
  const geaendert = wahl !== kategorie;

  return (
    <div className="steuer">
      <label className="aufklappwahl">
        <span className="unsichtbar">Kategorie</span>
        <select
          value={wahl}
          onChange={(e) => {
            setWahl(e.target.value as Kategorie);
            setMeldung(null);
          }}
          disabled={blockiert}
        >
          {KATEGORIEN.map((k) => (
            <option key={k} value={k}>
              {KATEGORIE_LABEL[k]}
            </option>
          ))}
        </select>
      </label>

      {geaendert && (
        <div className="steuer-schritt">
          <input
            type="text"
            value={grund}
            onChange={(e) => setGrund(e.target.value)}
            placeholder="Grund (freiwillig)"
            aria-label="Grund der Umbuchung (freiwillig)"
            disabled={blockiert}
          />
          {HEIKLE_KATEGORIEN.includes(wahl) && !heikel && (
            <p className="hinweis">
              „{KATEGORIE_LABEL[wahl]}“ gilt als heikel. Die Sperre für
              KI-Entwürfe setzt sich dadurch nicht von selbst.
            </p>
          )}
          <div className="knopfreihe">
            <button
              type="button"
              onClick={async () => {
                const r = await schicke(
                  { kategorie: wahl, begruendung: grund },
                  `Umgebucht auf „${KATEGORIE_LABEL[wahl]}“.`,
                );
                if (r.ok) setGrund("");
              }}
              disabled={blockiert}
            >
              Übernehmen
            </button>
            <button
              type="button"
              data-art="still"
              onClick={() => {
                setWahl(kategorie);
                setGrund("");
              }}
              disabled={blockiert}
            >
              Abbrechen
            </button>
          </div>
        </div>
      )}
      <Rueckmeldung m={meldung} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Sperre für KI-Entwürfe ("heikel")
// ---------------------------------------------------------------------------

export function SperreWahl({ id, heikel }: { id: string; heikel: boolean }) {
  const { schicke, blockiert, meldung } = useAenderung(id);
  const [offen, setOffen] = useState(false);
  const [grund, setGrund] = useState("");
  const reicht = grund.trim().length >= BEGRUENDUNG_MINDESTLAENGE;

  if (!heikel) {
    return (
      <div className="steuer">
        <div className="steuer-zeile">
          <span>Erlaubt</span>
          <button
            type="button"
            className="textknopf"
            onClick={() =>
              void schicke({ heikel: true }, "Gesperrt. Die KI schreibt hier nichts mehr vor.")
            }
            disabled={blockiert}
          >
            Sperren
          </button>
        </div>
        <Rueckmeldung m={meldung} />
      </div>
    );
  }

  return (
    <div className="steuer">
      <div className="steuer-zeile">
        <span>
          <span className="punkt" data-art="fehl" aria-hidden="true" />
          Gesperrt (heikel)
        </span>
        {!offen && (
          <button
            type="button"
            className="textknopf"
            onClick={() => setOffen(true)}
            disabled={blockiert}
          >
            Aufheben …
          </button>
        )}
      </div>
      {offen && (
        <div className="steuer-schritt">
          <input
            type="text"
            value={grund}
            onChange={(e) => setGrund(e.target.value)}
            placeholder="Warum ist das nicht heikel?"
            aria-label={`Begründung (mindestens ${BEGRUENDUNG_MINDESTLAENGE} Zeichen)`}
            disabled={blockiert}
            autoFocus
          />
          <p className="hinweis">
            Danach darf die KI hier Entwürfe vorschreiben. Der Grund steht in
            den Änderungen.
          </p>
          <div className="knopfreihe">
            <button
              type="button"
              onClick={async () => {
                const r = await schicke(
                  { heikel: false, begruendung: grund },
                  "Sperre aufgehoben.",
                );
                if (r.ok) {
                  setOffen(false);
                  setGrund("");
                }
              }}
              disabled={blockiert || !reicht}
            >
              Aufheben
            </button>
            <button
              type="button"
              data-art="still"
              onClick={() => {
                setOffen(false);
                setGrund("");
              }}
              disabled={blockiert}
            >
              Abbrechen
            </button>
          </div>
        </div>
      )}
      <Rueckmeldung m={meldung} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Ohne Antwort schließen
// ---------------------------------------------------------------------------

export function OhneAntwort({
  id,
  offeneEntwuerfe,
}: {
  id: string;
  offeneEntwuerfe: number;
}) {
  const { schicke, blockiert, meldung } = useAenderung(id);
  const [offen, setOffen] = useState(false);
  const [grund, setGrund] = useState("");
  const reicht = grund.trim().length >= OHNE_ANTWORT_MINDESTLAENGE;

  if (!offen) {
    return (
      <div className="steuer">
        <button
          type="button"
          className="textknopf"
          onClick={() => setOffen(true)}
          disabled={blockiert}
        >
          Ohne Antwort schließen …
        </button>
        <Rueckmeldung m={meldung} />
      </div>
    );
  }

  return (
    <div className="steuer steuer-schritt">
      <input
        type="text"
        value={grund}
        onChange={(e) => setGrund(e.target.value)}
        placeholder="Warum braucht das keine Antwort?"
        aria-label={`Grund (mindestens ${OHNE_ANTWORT_MINDESTLAENGE} Zeichen)`}
        disabled={blockiert}
        autoFocus
      />
      <p className="hinweis">
        Für Mails, die nur zur Kenntnis sind. Der Vorgang geht auf
        „Erledigt“
        {offeneEntwuerfe > 0
          ? offeneEntwuerfe === 1
            ? ", der offene Entwurf wird verworfen."
            : `, die ${offeneEntwuerfe} offenen Entwürfe werden verworfen.`
          : "."}
      </p>
      <div className="knopfreihe">
        <button
          type="button"
          onClick={async () => {
            const r = await schicke({ ohne_antwort: grund }, null);
            if (r.ok) {
              setOffen(false);
              setGrund("");
            }
          }}
          disabled={blockiert || !reicht}
        >
          Schließen
        </button>
        <button
          type="button"
          data-art="still"
          onClick={() => {
            setOffen(false);
            setGrund("");
          }}
          disabled={blockiert}
        >
          Abbrechen
        </button>
      </div>
      <Rueckmeldung m={meldung} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Entwurf nachziehen
// ---------------------------------------------------------------------------

export function EntwurfNachziehen({ id }: { id: string }) {
  const { schicke, blockiert, meldung, setMeldung } = useAenderung(id);

  return (
    <div className="nachziehen">
      <button
        type="button"
        onClick={async () => {
          const r = await schicke({ entwurf_nachziehen: true }, null);
          const n = r.daten?.nachgezogen as { fehler?: string } | undefined;
          if (r.ok && n?.fehler) {
            setMeldung({ art: "warn", text: n.fehler });
          }
        }}
        disabled={blockiert}
      >
        <ZeichenFunkeln />
        {blockiert ? "Die KI schreibt …" : "Antwort vorschreiben lassen"}
      </button>
      <span className="hinweis">Es entsteht nur ein Entwurf – gesendet wird nichts.</span>
      <Rueckmeldung m={meldung} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Haus und Einheit
// ---------------------------------------------------------------------------

export interface ZuordnungAuswahl {
  objekte: Array<{ id: string; name: string }>;
  einheiten: Array<{ id: string; bezeichnung: string; objekt_id: string }>;
}

/**
 * Welchem Haus, welcher Einheit ein Vorgang gehoert (01.12.2026).
 *
 * Bis heute stand dort fuer viele Vorgaenge "Keinem Haus zugeordnet", und
 * es gab keinen Weg, das zu aendern. Jetzt: anklicken, waehlen,
 * uebernehmen. Ist der Kontakt Mieter, steht sein Mietverhaeltnis als
 * Vorschlag da -- ein Klick, und der Vorgang gehoert zu seinem Zimmer.
 */
export function ZuordnungWahl({
  id,
  objekt,
  einheit,
  auswahl,
  vorschlag,
}: {
  id: string;
  objekt: { id: string; name: string } | null;
  einheit: { id: string; name: string } | null;
  auswahl: ZuordnungAuswahl;
  /** Aus dem Mietverhaeltnis des Kontakts, wenn der Vorgang noch nichts hat. */
  vorschlag?: { objekt_id: string; einheit_id: string; text: string } | null;
}) {
  const { schicke, blockiert, meldung } = useAenderung(id);
  const [offen, setOffen] = useState(false);
  const [o, setO] = useState(objekt?.id ?? "");
  const [e, setE] = useState(einheit?.id ?? "");
  const einheiten = auswahl.einheiten.filter((x) => !o || x.objekt_id === o);

  async function uebernehmen(objektId: string, einheitId: string) {
    const r = await schicke(
      { zuordnung: { objekt_id: objektId || null, einheit_id: einheitId || null } },
      "Zugeordnet.",
    );
    if (r.ok) setOffen(false);
  }

  if (!offen) {
    return (
      <div className="steuer">
        {objekt ? (
          <>
            <a className="angabe-wert" href={`/objekt/${objekt.id}`}>
              {objekt.name}
            </a>
            {einheit && (
              <a className="angabe-zusatz" href={`/einheit/${einheit.id}`}>
                {einheit.name}
              </a>
            )}
          </>
        ) : (
          <span className="angabe-leer">Keinem Haus zugeordnet</span>
        )}
        {!objekt && vorschlag && (
          <button
            type="button"
            className="vorschlag-knopf"
            onClick={() => void uebernehmen(vorschlag.objekt_id, vorschlag.einheit_id)}
            disabled={blockiert}
            title="Aus dem Mietverhältnis des Kontakts"
          >
            {vorschlag.text} übernehmen
          </button>
        )}
        <button
          type="button"
          className="textknopf"
          onClick={() => {
            setO(objekt?.id ?? "");
            setE(einheit?.id ?? "");
            setOffen(true);
          }}
          disabled={blockiert}
        >
          {objekt ? "Ändern" : "Zuordnen …"}
        </button>
        <Rueckmeldung m={meldung} />
      </div>
    );
  }

  return (
    <div className="steuer steuer-schritt">
      <label className="aufklappwahl">
        <span className="unsichtbar">Haus</span>
        <select
          value={o}
          onChange={(ev) => {
            setO(ev.target.value);
            setE("");
          }}
          disabled={blockiert}
        >
          <option value="">Kein Haus</option>
          {auswahl.objekte.map((x) => (
            <option key={x.id} value={x.id}>
              {x.name}
            </option>
          ))}
        </select>
      </label>
      <label className="aufklappwahl">
        <span className="unsichtbar">Einheit</span>
        <select value={e} onChange={(ev) => setE(ev.target.value)} disabled={blockiert || !o}>
          <option value="">{o ? "Ganzes Haus" : "Erst ein Haus wählen"}</option>
          {einheiten.map((x) => (
            <option key={x.id} value={x.id}>
              {x.bezeichnung}
            </option>
          ))}
        </select>
      </label>
      <div className="knopfreihe">
        <button type="button" onClick={() => void uebernehmen(o, e)} disabled={blockiert}>
          Übernehmen
        </button>
        <button type="button" data-art="still" onClick={() => setOffen(false)} disabled={blockiert}>
          Abbrechen
        </button>
      </div>
      <Rueckmeldung m={meldung} />
    </div>
  );
}
