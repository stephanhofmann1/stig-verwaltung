"use client";

import { useEffect } from "react";
import {
  KOPF_GESAMT,
  KOPF_GEWECHSELT,
  KOPF_MANDANT,
  kopfNoetig,
  vorausladen,
  wiederholbar,
} from "@/lib/mandantwaechter";

/**
 * Hält dieses Fenster in seinem Bereich.
 *
 * Warum es das braucht, steht in lib/mandantwaechter.ts: Der aktive
 * Mandant steht im Cookie, und ein Wechsel in einem anderen Fenster
 * verschiebt ihn auch für dieses.
 *
 * WAS ER TUT
 *
 * Er legt sich einmal um window.fetch. Jede eigene Anfrage bekommt den
 * Bereich mit, in dem diese Seite gebaut wurde. Kommt sie mit der Marke
 * aus proxy.ts zurück, holt er den Bereich zurück -- über
 * /api/mandant/wechseln, also mit derselben Prüfung wie der Umschalter --
 * und schickt die Anfrage ein zweites Mal. Ein drittes Mal gibt es nicht:
 * Klappt es dann noch nicht, sieht die Seite die Antwort mit dem Satz
 * "Bitte die Seite neu laden".
 *
 * WARUM window.fetch UND NICHT JEDE KOMPONENTE EINZELN
 *
 * Es sind über dreißig Stellen, die Anfragen schicken, dazu die
 * Seitenwechsel des Routers. Eine Stelle, die vergessen wird, wäre genau
 * die, an der etwas im falschen Bereich landet. Der Router holt seine
 * Seiten ebenfalls über fetch -- auch ein Klick auf einen Verweis bleibt
 * damit im Bereich des Fensters.
 *
 * Er sitzt im Wurzel-Layout und wird bei jedem vollständigen Laden neu
 * gebaut. Nach einem Wechsel lädt MandantWahl die Seite ganz neu
 * (window.location.assign), der Wächter bekommt dann den neuen Bereich.
 */

interface Stand {
  mandant: string;
  gesamt: boolean;
}

let stand: Stand | null = null;
let installiert = false;
let laufendeRueckholung: Promise<boolean> | null = null;

/**
 * Den Bereich des Fensters wiederherstellen.
 *
 * Gleichzeitige Anfragen bekommen gleichzeitig die Marke -- zurückgeholt
 * wird trotzdem nur einmal, alle warten auf denselben Versuch.
 */
function zurueckholen(original: typeof fetch, s: Stand): Promise<boolean> {
  if (laufendeRueckholung) return laufendeRueckholung;
  const versuch = (async () => {
    try {
      const r = await original("/api/mandant/wechseln", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ mandant: s.mandant }),
      });
      if (!r.ok) return false;
      if (s.gesamt) {
        const g = await original("/api/mandant/gesamtsicht", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ an: true }),
        });
        if (!g.ok) return false;
      }
      return true;
    } catch {
      return false;
    }
  })();
  laufendeRueckholung = versuch;
  void versuch.finally(() => {
    if (laufendeRueckholung === versuch) laufendeRueckholung = null;
  });
  return versuch;
}

/** Die Kopfzeilen einer Anfrage, gleich ob als Request oder als init. */
function kopfDer(eingabe: RequestInfo | URL, init?: RequestInit): Headers {
  const kopf = new Headers(
    typeof Request !== "undefined" && eingabe instanceof Request ? eingabe.headers : undefined,
  );
  if (init?.headers) new Headers(init.headers).forEach((wert, name) => kopf.set(name, wert));
  return kopf;
}

function installiere() {
  if (installiert || typeof window === "undefined") return;
  installiert = true;
  const original = window.fetch.bind(window);

  const bewacht: typeof fetch = async (eingabe, init) => {
    const s = stand;
    if (!s) return original(eingabe, init);

    const istAnfrage = typeof Request !== "undefined" && eingabe instanceof Request;
    let adresse: URL;
    try {
      adresse = new URL(
        istAnfrage ? (eingabe as Request).url : String(eingabe),
        window.location.href,
      );
    } catch {
      return original(eingabe, init);
    }
    if (!kopfNoetig(adresse, window.location.origin)) return original(eingabe, init);

    // Vorausladen bleibt, wie es war. Der Router lädt Seiten vorab, sobald
    // ein Verweis ins Bild kommt -- auch in einem Fenster, das gerade
    // niemand benutzt. Mit dem Wächter holte jedes davon seinen Bereich
    // zurück, und zwei offene Fenster schaukelten sich gegenseitig hin
    // und her; abgewiesen merkte sich der Router den Verweis als
    // "ganz neu laden", und der Klick verlöre den Wächter. Die Seiten
    // hier sind dynamisch: Vorab kommt nur das Gerüst, die Daten holt
    // der Klick -- und der läuft mit Wächter.
    if (vorausladen(kopfDer(eingabe, init))) return original(eingabe, init);

    // Nur was sich ein zweites Mal schicken lässt, bekommt den Wächter.
    if (init?.body !== undefined && !wiederholbar(init.body)) {
      return original(eingabe, init);
    }
    if (istAnfrage && (eingabe as Request).bodyUsed) return original(eingabe, init);

    const sende = () => {
      const kopf = kopfDer(eingabe, init);
      kopf.set(KOPF_MANDANT, s.mandant);
      kopf.set(KOPF_GESAMT, s.gesamt ? "1" : "0");
      const ziel = istAnfrage ? (eingabe as Request).clone() : eingabe;
      return original(ziel, { ...init, headers: kopf });
    };

    const erste = await sende();
    if (erste.status !== 409 || erste.headers.get(KOPF_GEWECHSELT) !== "1") {
      return erste;
    }
    if (!(await zurueckholen(original, s))) return erste;
    return sende();
  };

  window.fetch = bewacht;
}

export function MandantWaechter({
  mandant,
  gesamt,
}: {
  /** Der Mandant, in dem diese Seite gebaut wurde. */
  mandant: string;
  /** Gesamtsicht an, als die Seite gebaut wurde. */
  gesamt: boolean;
}) {
  useEffect(() => {
    stand = { mandant, gesamt };
    installiere();
  }, [mandant, gesamt]);
  return null;
}
