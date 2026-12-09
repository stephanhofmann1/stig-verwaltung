"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Herkunft, type HerkunftDaten, type WeisungAnzeige, type UebergangenAnzeige } from "@/components/Herkunft";
import {
  EntwurfAnweisung,
  type FassungAnzeige,
} from "@/components/EntwurfAnweisung";
import { Anhaenge } from "@/components/Anhaenge";
import { EmpfaengerFeld } from "@/components/EmpfaengerFeld";

/**
 * Ein Entwurf in der Freigabe und in der Vorgangsakte.
 *
 * WAS AM 03.11.2026 DAZUKOMMT
 *
 * Die Karte zeigte den Text, eine Notiz und zwei Knoepfe. Woher der Text
 * stammt, stand nicht da, und steuern liess sich nichts. Jetzt stehen
 * hier drei Dinge mehr: die Herkunft (Herkunft.tsx), das Anweisungsfeld
 * samt Fassungshistorie (EntwurfAnweisung.tsx) und -- wenn Dauerweisungen
 * gewirkt haben -- welche das waren.
 *
 * WARUM DIE KARTE DIE HERKUNFT SELBST HOLT
 *
 * Dieselbe Karte steht an zwei Stellen: in der Freigabeliste
 * (components/FreigabeListe.tsx) und in der Vorgangsakte
 * (app/vorgang/[id]/page.tsx). Beide brauchen dieselbe Auskunft. Sie als
 * Prop durchzureichen hiesse, sie an zwei Orten zu laden und an zwei
 * Orten richtig zu halten -- und eine der beiden Darstellungen waere
 * irgendwann falsch. Deshalb ein Abruf von GET /api/entwurf/[id] beim
 * Erscheinen der Karte: ein Weg, eine Antwort.
 *
 * Alle neuen Eigenschaften sind freiwillig. Die Karte wird aus einer
 * Seite gerendert, die nicht zu dieser Aenderung gehoert; eine neue
 * Pflichteigenschaft haette sie zerbrochen.
 */

interface Props {
  id: string;
  betreff: string;
  koerper: string;
  empfaenger: string[];
  /**
   * Nur bei WhatsApp (09.12.2026): die Nummer, an die der Entwurf geht.
   * Dann gibt es keine Mailadresse, und das Feld "An" ist nicht änderbar.
   */
  whatsapp?: string | null;
  verfasstVon: "agent" | "mensch" | null;
  notiz: string | null;
  /** Zeigt zusätzlich den Vorgang an — für die Freigabe-Liste. */
  vorgang?: { nummer: number; betreff: string; id: string } | null;
  /**
   * Serverseitig geladene Herkunft. Wird sie mitgegeben, erscheint sie
   * sofort; ohne sie holt die Karte sie selbst.
   */
  herkunft?: HerkunftDaten | null;
}

interface Steuerung {
  herkunft: HerkunftDaten;
  fassungen: FassungAnzeige[];
  weisungen: WeisungAnzeige[];
  weisungen_uebergangen: UebergangenAnzeige[];
}

export function EntwurfKarte(p: Props) {
  const router = useRouter();
  const [text, setText] = useState(p.koerper);
  /**
   * Der Text, gegen den "geaendert" gemessen wird.
   *
   * Nicht p.koerper: Nach einer Nacherzeugung steht ein neuer Text im
   * Feld, der schon gespeichert ist. Gegen p.koerper gemessen waere er
   * "geaendert", und die Karte wuerde ihn beim Senden erneut speichern
   * und als Handfassung in die Historie schreiben -- eine Fassung, die
   * niemand geschrieben hat.
   */
  const [gespeichert, setGespeichert] = useState(p.koerper);
  const [meldung, setMeldung] = useState<{ art: "ok" | "fehler"; text: string } | null>(null);
  const [laeuft, start] = useTransition();
  const [busy, setBusy] = useState(false);
  const [steuerung, setSteuerung] = useState<Steuerung | null>(null);
  const feld = useRef<HTMLTextAreaElement>(null);
  // Die Empfaenger koennen in der Karte nachgetragen werden
  // (EmpfaengerFeld). Ohne Empfaenger kann nichts hinausgehen.
  const [empfaenger, setEmpfaenger] = useState<string[]>(p.empfaenger);
  const ohneEmpfaenger = !p.whatsapp && empfaenger.length === 0;

  const geaendert = text !== gespeichert;

  /*
    Das Textfeld waechst mit dem Text (01.12.2026). Vorher hatte es eine
    feste Hoehe, und die Grussformel stand schon hinter dem Rand -- wer
    gegenlas, sah den Schluss der Mail nicht, die er gleich sendet.
    `field-sizing: content` (globals.css) kann das in Chrome allein; hier
    fuer alle anderen Browser dasselbe von Hand.
  */
  useEffect(() => {
    const f = feld.current;
    if (!f) return;
    f.style.height = "auto";
    f.style.height = `${f.scrollHeight + 2}px`;
  }, [text]);

  /**
   * Holt die Herkunft -- und setzt nichts.
   *
   * Das Trennen von Holen und Setzen ist kein Selbstzweck: Der Aufruf
   * steht einmal in einem Effekt und einmal in einem Klick, und ein
   * setState unmittelbar im Effektkoerper loest Folgedarstellungen aus
   * (react-hooks/set-state-in-effect). Gesetzt wird deshalb im
   * Rueckruf, nicht im Effekt.
   *
   * Ohne Herkunft ist die Karte weniger wert, aber nicht kaputt:
   * Freigeben und Verwerfen muessen auch dann gehen, wenn diese Auskunft
   * nicht kommt. Deshalb null statt eines Fehlers.
   */
  const lade = useCallback(async (): Promise<Steuerung | null> => {
    try {
      const r = await fetch(`/api/entwurf/${p.id}`);
      if (!r.ok) return null;
      const d = (await r.json()) as Steuerung & { ok?: boolean };
      if (!d.ok) return null;
      return {
        herkunft: d.herkunft,
        fassungen: d.fassungen ?? [],
        weisungen: d.weisungen ?? [],
        weisungen_uebergangen: d.weisungen_uebergangen ?? [],
      };
    } catch {
      return null;
    }
  }, [p.id]);

  useEffect(() => {
    // `aktuell` fangt den Fall ab, dass die Karte schon weg ist, wenn die
    // Antwort kommt -- nach einem Versand raeumt router.refresh() die
    // Liste neu auf, und die Abfrage laeuft noch.
    let aktuell = true;
    void lade().then((d) => {
      if (aktuell && d) setSteuerung(d);
    });
    return () => {
      aktuell = false;
    };
  }, [lade]);

  async function speichern() {
    const r = await fetch(`/api/entwurf/${p.id}`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ koerper: text }),
    });
    return r.ok;
  }

  async function senden() {
    setBusy(true);
    setMeldung(null);
    try {
      if (geaendert) {
        const ok = await speichern();
        if (!ok) {
          setMeldung({ art: "fehler", text: "Änderung konnte nicht gespeichert werden." });
          return;
        }
        setGespeichert(text);
      }
      const r = await fetch(`/api/entwurf/${p.id}`, { method: "POST" });
      const d = await r.json();
      if (!r.ok || !d.ok) {
        setMeldung({ art: "fehler", text: d.fehler ?? "Versand fehlgeschlagen." });
        return;
      }
      setMeldung({ art: "ok", text: "Gesendet." });
      start(() => router.refresh());
    } finally {
      setBusy(false);
    }
  }

  /**
   * Macht aus dem Entwurf einen Brief (lib/briefe.ts, ausEntwurf).
   *
   * Der Weg für Empfänger ohne Mailadresse und für alles, dessen Zugang
   * nachweisbar sein muss -- Mahnung, Zahlungserinnerung. Die Mail-Fassung
   * wird dabei verworfen, damit derselbe Text nicht zweimal hinausgeht.
   * Versendet wird der Brief erst auf /briefe, nach einem Probelauf.
   */
  async function alsBrief() {
    if (!window.confirm("Diesen Entwurf als Brief anlegen? Die Mail-Fassung wird dabei verworfen.")) {
      return;
    }
    setBusy(true);
    setMeldung(null);
    try {
      if (geaendert) {
        const ok = await speichern();
        if (!ok) {
          setMeldung({ art: "fehler", text: "Änderung konnte nicht gespeichert werden." });
          return;
        }
        setGespeichert(text);
      }
      const r = await fetch("/api/briefe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ aus_entwurf: p.id }),
      });
      const d = (await r.json()) as { fehler?: string };
      if (!r.ok) {
        setMeldung({ art: "fehler", text: d.fehler ?? "Brief konnte nicht angelegt werden." });
        return;
      }
      start(() => router.push("/briefe"));
    } finally {
      setBusy(false);
    }
  }

  async function verwerfen() {
    setBusy(true);
    try {
      await fetch(`/api/entwurf/${p.id}`, { method: "DELETE" });
      start(() => router.refresh());
    } finally {
      setBusy(false);
    }
  }

  const daten = steuerung?.herkunft ?? p.herkunft ?? null;

  return (
    <section className="entwurf">
      <div className="entwurf-kopf">
        {p.vorgang && (
          <a href={`/vorgang/${p.vorgang.id}`}>
            <strong className="ziffern">
              {String(p.vorgang.nummer).padStart(4, "0")}
            </strong>{" "}
            {p.vorgang.betreff}
          </a>
        )}
        {p.whatsapp ? (
          <span className="entwurf-whatsapp">WhatsApp an {p.whatsapp}</span>
        ) : (
          <EmpfaengerFeld
            id={p.id}
            empfaenger={empfaenger}
            geaendert={setEmpfaenger}
            blockiert={busy || laeuft}
          />
        )}
        <span>{p.betreff}</span>
        {/* Die Quelle gehoert in den Kopf und nicht nur ins Aufklappbare:
            "vorgeschrieben" sagte bisher nicht, ob ein Textbaustein oder
            ein Sprachmodell geschrieben hat -- und das ist der
            Unterschied, der beim Gegenlesen zaehlt.

            Seit dem 01.12.2026 EINE Pille statt zwei ("vorgeschrieben"
            und "Sprachmodell" sagten zur Haelfte dasselbe): Sie nennt die
            Quelle, sobald sie bekannt ist, und bis dahin, dass der Text
            nicht von Hand stammt. */}
        {daten?.entwurf_quelle === "modell" ? (
          <span className="marker" data-art="agent">
            KI-Entwurf
          </span>
        ) : daten?.entwurf_quelle === "regel" ? (
          <span className="marker">Textbaustein</span>
        ) : (
          p.verfasstVon === "agent" && (
            <span className="marker" data-art="agent">
              vorgeschrieben
            </span>
          )
        )}
        {steuerung && steuerung.fassungen.length > 1 && (
          <span className="marker ziffern">
            Fassung {daten?.entwurf_fassung_nr ?? steuerung.fassungen.length}
          </span>
        )}
      </div>

      {p.notiz && <p className="entwurf-notiz">{p.notiz}</p>}

      {daten && (
        <Herkunft
          daten={daten}
          weisungen={steuerung?.weisungen ?? []}
          uebergangen={steuerung?.weisungen_uebergangen ?? []}
        />
      )}

      <textarea
        ref={feld}
        value={text}
        onChange={(e) => setText(e.target.value)}
        spellCheck
        aria-label="Entwurfstext"
      />

      {/*
        DAS ANWEISUNGSFELD STEHT DIREKT AM TEXT (geaendert 07.11.2026)

        Vorher stand es unter dem Textfeld, den Anhaengen UND der
        Knopfreihe, mit der Begruendung: "Der haeufigste Fall bleibt
        Gegenlesen und Freigeben. Wer etwas aendern will, liest ohnehin
        weiter."

        Die Benutzung hat das widerlegt. Es war die unsichtbarste Stelle
        der Karte, und wer nicht weiss, dass das Feld existiert, liest
        nicht weiter -- der schreibt den Text von Hand um. Damit war
        genau die Steuerung verborgen, um die es bei diesem Feld geht.

        Jetzt steht es unmittelbar unter dem Entwurfstext, weil es
        dasselbe tut wie der Text selbst: beide aendern, was gesendet
        wird. Der eine von Hand, das andere auf Anweisung. Die zwei Wege
        gehoeren nebeneinander.

        Die Anhaenge bleiben bewusst DAHINTER und damit unmittelbar vor
        den Knoepfen -- sie sind nicht Teil des Schreibens, sondern die
        letzte Kontrolle vor dem Senden.
      */}
      {steuerung && (
        <EntwurfAnweisung
          id={p.id}
          fassungen={steuerung.fassungen}
          weisungen={steuerung.weisungen}
          blockiert={busy || laeuft}
          uebernehmen={(neuerText, fassungen) => {
            setText(neuerText);
            // Der neue Text ist serverseitig schon gespeichert. Ohne diese
            // Zeile hielte die Karte ihn fuer eine ungespeicherte
            // Aenderung.
            setGespeichert(neuerText);
            setSteuerung((s) => (s ? { ...s, fassungen } : s));
            // Die Herkunft hat sich mitgeaendert (Quelle, Modell,
            // Fassungsnummer). Nachladen statt im Browser nachzurechnen.
            void lade().then((d) => d && setSteuerung(d));
          }}
        />
      )}

      {/* Die Anhaenge stehen unmittelbar vor den Knoepfen: Wer
          gegenliest, soll sie sehen, bevor er auf "Senden" klickt -- und
          nicht darunter, wo sie beim Ueberfliegen wegfallen. */}
      <Anhaenge nachrichtId={p.id} aenderbar blockiert={busy || laeuft} />

      <div className="knopfreihe">
        <button
          onClick={senden}
          disabled={busy || laeuft || ohneEmpfaenger}
          title={ohneEmpfaenger ? "Erst oben einen Empfänger eintragen" : undefined}
        >
          {busy ? "Sendet…" : "Senden"}
        </button>
        <button data-art="still" onClick={verwerfen} disabled={busy || laeuft}>
          Verwerfen
        </button>
        <button data-art="still" onClick={alsBrief} disabled={busy || laeuft}>
          Als Brief
        </button>
        {ohneEmpfaenger && !meldung && (
          <span className="rueckmeldung" data-art="warn">
            Ohne Empfänger geht nichts hinaus – oben eintragen.
          </span>
        )}
        {geaendert && !meldung && !ohneEmpfaenger && (
          <span className="rueckmeldung">Geändert — wird beim Senden übernommen.</span>
        )}
        {meldung && (
          <span className="rueckmeldung" data-art={meldung.art === "fehler" ? "fehler" : undefined}>
            {meldung.text}
          </span>
        )}
      </div>

    </section>
  );
}
