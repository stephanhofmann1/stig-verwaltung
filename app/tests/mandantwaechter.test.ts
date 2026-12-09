import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { NextRequest } from "next/server";

import { baueSitzung } from "../lib/sitzung";
import {
  KOPF_GESAMT,
  KOPF_GEWECHSELT,
  KOPF_MANDANT,
  kopfNoetig,
  ohneVergleich,
  weichtAb,
  wiederholbar,
} from "../lib/mandantwaechter";
import { ohneKommentare } from "./quelltext";

/**
 * Jedes Fenster arbeitet in dem Bereich, den es anzeigt (09.12.2026).
 *
 * Der Fehler: Der aktive Mandant steht im Cookie, und das gilt für den
 * ganzen Browser. Wechselte ein anderes Fenster den Bereich, lief die
 * nächste Anfrage eines schon offenen Fensters still im anderen Bereich
 * -- Uploads scheiterten mit "nicht gefunden", und was keinen Bezug
 * prüft, wäre im falschen Bereich gelandet.
 *
 * Die Tests halten fest:
 *  - eine Anfrage mit abweichendem Bereich wird NICHT ausgeführt,
 *  - ohne Angabe des Fensters bleibt alles wie bisher,
 *  - der Weg hinaus (wechseln, Gesamtsicht, Anmelden) wird nie geprüft,
 *  - der Wächter im Browser reagiert nur auf die eigene Marke,
 *  - "Nichts gefunden" fragt erst die anderen Bereiche dieses Kontos.
 *
 * Alle Kennungen sind erfunden.
 */

process.env.SITZUNG_GEHEIMNIS ??= "x".repeat(40);

const STIG = "11111111-1111-4111-8111-111111111111";
const PRIVAT = "22222222-2222-4222-8222-222222222222";

const lies = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

async function proxyAufruf(
  pfad: string,
  {
    methode = "GET",
    cookieMandant = STIG,
    fenster,
    fensterGesamt,
    cookieGesamt = false,
  }: {
    methode?: string;
    cookieMandant?: string;
    fenster?: string;
    fensterGesamt?: boolean;
    cookieGesamt?: boolean;
  } = {},
) {
  const { proxy } = await import("../proxy");
  const kekse = [
    `stig_sitzung=${baueSitzung({
      name: "stephan",
      mandant: cookieMandant,
      rolle: "verwalter",
      heimat: STIG,
    })}`,
  ];
  if (cookieGesamt) kekse.push("stig_gesamt=1");
  const kopf: Record<string, string> = { cookie: kekse.join("; ") };
  if (fenster) kopf[KOPF_MANDANT] = fenster;
  if (fensterGesamt !== undefined) kopf[KOPF_GESAMT] = fensterGesamt ? "1" : "0";
  const anfrage = new NextRequest(`https://stig-immobilien.de${pfad}`, {
    method: methode,
    headers: kopf,
  });
  return proxy(anfrage);
}

const durchgelassen = (r: Response) => r.headers.get("x-middleware-next") === "1";

describe("Bereich des Fensters gegen den Bereich im Cookie", () => {
  test("gleich: keine Abweichung", () => {
    assert.equal(
      weichtAb({ fenster: PRIVAT, fensterGesamt: false, cookie: PRIVAT, cookieGesamt: false }),
      false,
    );
  });

  test("anderer Mandant: Abweichung", () => {
    assert.equal(
      weichtAb({ fenster: PRIVAT, fensterGesamt: false, cookie: STIG, cookieGesamt: false }),
      true,
    );
  });

  test("Gesamtsicht nur auf einer Seite: Abweichung", () => {
    assert.equal(
      weichtAb({ fenster: STIG, fensterGesamt: false, cookie: STIG, cookieGesamt: true }),
      true,
    );
    assert.equal(
      weichtAb({ fenster: STIG, fensterGesamt: true, cookie: STIG, cookieGesamt: false }),
      true,
    );
  });
});

describe("proxy.ts: abweichender Bereich", () => {
  test("ein Upload im falschen Bereich wird nicht ausgeführt", async () => {
    const r = await proxyAufruf("/api/dokumente", {
      methode: "POST",
      cookieMandant: STIG,
      fenster: PRIVAT,
      fensterGesamt: false,
    });
    assert.equal(r.status, 409);
    assert.equal(r.headers.get(KOPF_GEWECHSELT), "1");
    assert.equal(durchgelassen(r), false);
  });

  test("auch Lesen und Seitenwechsel bleiben im Bereich des Fensters", async () => {
    const r = await proxyAufruf("/mietverhaeltnis/abc", {
      cookieMandant: STIG,
      fenster: PRIVAT,
      fensterGesamt: false,
    });
    assert.equal(r.status, 409);
    assert.equal(r.headers.get(KOPF_GEWECHSELT), "1");
  });

  test("gleicher Bereich: durchgelassen", async () => {
    const r = await proxyAufruf("/api/dokumente", {
      methode: "POST",
      cookieMandant: PRIVAT,
      fenster: PRIVAT,
      fensterGesamt: false,
    });
    assert.ok(durchgelassen(r));
  });

  test("ohne Angabe des Fensters bleibt alles wie bisher", async () => {
    const r = await proxyAufruf("/api/dokumente", { methode: "POST", cookieMandant: STIG });
    assert.ok(durchgelassen(r));
  });

  test("der Weg hinaus wird nie verglichen", async () => {
    for (const pfad of ["/api/mandant/wechseln", "/api/mandant/gesamtsicht", "/api/mandant"]) {
      const r = await proxyAufruf(pfad, {
        methode: "POST",
        cookieMandant: STIG,
        fenster: PRIVAT,
        fensterGesamt: false,
      });
      assert.ok(durchgelassen(r), pfad);
    }
  });

  test("Gesamtsicht aus einem anderen Fenster: Marke statt 'nur lesen'", async () => {
    const r = await proxyAufruf("/api/stammdaten", {
      methode: "POST",
      cookieMandant: PRIVAT,
      cookieGesamt: true,
      fenster: PRIVAT,
      fensterGesamt: false,
    });
    assert.equal(r.status, 409);
    assert.equal(r.headers.get(KOPF_GEWECHSELT), "1");
  });

  test("echte Gesamtsicht schreibt weiterhin nicht -- ohne Marke", async () => {
    const r = await proxyAufruf("/api/stammdaten", {
      methode: "POST",
      cookieMandant: PRIVAT,
      cookieGesamt: true,
      fenster: PRIVAT,
      fensterGesamt: true,
    });
    assert.equal(r.status, 409);
    assert.equal(r.headers.get(KOPF_GEWECHSELT), null);
  });
});

describe("Welche Anfragen den Bereich mitbekommen", () => {
  const hier = "https://stig-immobilien.de";

  test("eigene Schnittstellen und Seiten ja", () => {
    assert.ok(kopfNoetig(new URL(`${hier}/api/dokumente`), hier));
    assert.ok(kopfNoetig(new URL(`${hier}/mietverhaeltnis/abc?_rsc=1`), hier));
  });

  test("fremde Adressen nie", () => {
    assert.equal(kopfNoetig(new URL("https://example.org/api/dokumente"), hier), false);
  });

  test("statische Dateien und der Weg hinaus nicht", () => {
    assert.equal(kopfNoetig(new URL(`${hier}/_next/static/chunks/a.js`), hier), false);
    assert.equal(kopfNoetig(new URL(`${hier}/api/mandant/wechseln`), hier), false);
    assert.equal(kopfNoetig(new URL(`${hier}/api/anmelden`), hier), false);
    assert.ok(ohneVergleich("/api/mandant"));
    assert.equal(ohneVergleich("/api/mandanten-irgendwas"), false);
  });

  test("nur wiederholbare Körper", () => {
    assert.ok(wiederholbar(undefined));
    assert.ok(wiederholbar(null));
    assert.ok(wiederholbar("{}"));
    assert.ok(wiederholbar(new FormData()));
    assert.ok(wiederholbar(new URLSearchParams("a=1")));
    assert.ok(wiederholbar(new Blob(["x"])));
    assert.ok(wiederholbar(new Uint8Array(2)));
    assert.equal(wiederholbar(new ReadableStream()), false);
  });
});

describe("Der Wächter im Browser", () => {
  const waechter = ohneKommentare(lies("../components/MandantWaechter.tsx"));
  const layout = ohneKommentare(lies("../app/layout.tsx"));

  test("reagiert nur auf die eigene Marke", () => {
    assert.match(waechter, /erste\.status !== 409 \|\| erste\.headers\.get\(KOPF_GEWECHSELT\) !== "1"/);
  });

  test("holt den Bereich über den Umschalter zurück, nicht an ihm vorbei", () => {
    assert.match(waechter, /"\/api\/mandant\/wechseln"/);
    assert.doesNotMatch(waechter, /document\.cookie/);
  });

  test("versucht es genau einmal neu", () => {
    const sendungen = waechter.match(/sende\(\)/g) ?? [];
    // Einmal der erste Versuch, einmal die Wiederholung.
    assert.equal(sendungen.length, 2);
  });

  test("hängt nur bei mehreren Bereichen im Layout", () => {
    assert.match(layout, /aktiv && zugaenge\.length > 1 && \(\s*<MandantWaechter/);
  });
});

describe("'Nichts gefunden' fragt erst die anderen Bereiche", () => {
  const anderswo = ohneKommentare(lies("../lib/anderswo.ts"));

  test("nur Bereiche, in die das Konto ohnehin darf", () => {
    assert.match(anderswo, /zugaengeFuer\(sitzung\)/);
    assert.match(anderswo, /mitMandant\(z\.mandant/);
  });

  test("feste Abfragen, kein Tabellenname aus der Anfrage", () => {
    assert.doesNotMatch(anderswo, /\$\{/);
  });

  for (const [seite, art] of [
    ["../app/mietverhaeltnis/[id]/page.tsx", "mietverhaeltnis"],
    ["../app/einheit/[id]/page.tsx", "einheit"],
    ["../app/objekt/[id]/page.tsx", "objekt"],
    ["../app/vorgang/[id]/page.tsx", "vorgang"],
  ] as const) {
    test(`${art}: erst fragen, dann aufgeben`, () => {
      const q = ohneKommentare(lies(seite));
      assert.match(
        q,
        new RegExp(
          `if \\(!kopf\\) \\{\\s*const anderswo = await anderswoGefunden\\("${art}", id\\);\\s*` +
            `if \\(anderswo\\) return <AnderemBereich \\{\\.\\.\\.anderswo\\} />;\\s*notFound\\(\\);`,
        ),
      );
    });
  }
});

describe("Vorausladen des Routers", () => {
  test("wird erkannt und bleibt ohne Wächter", async () => {
    const { vorausladen } = await import("../lib/mandantwaechter");
    assert.ok(vorausladen(new Headers({ "Next-Router-Prefetch": "1" })));
    assert.ok(vorausladen(new Headers({ "Next-Router-Segment-Prefetch": "/_tree" })));
    assert.equal(vorausladen(new Headers({ RSC: "1" })), false);
    const waechter = ohneKommentare(lies("../components/MandantWaechter.tsx"));
    assert.match(waechter, /if \(vorausladen\(kopfDer\(eingabe, init\)\)\) return original\(eingabe, init\);/);
  });
});
