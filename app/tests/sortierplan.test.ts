import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { findeEintrag, leseSortierplan, normalisierePfad } from "../lib/sortierplan";
import { leseAngabe } from "../lib/akten-angabe";
import { ohneKommentare } from "./quelltext";

/**
 * Import mit Sortierplan: die iCloud-Ablage geordnet in die Akten.
 * Alle Namen hier sind erfunden.
 */

const plan = JSON.stringify([
  { pfad: "Gießen/Makler/Exposé.pdf", bereich: "stig", haus: "Westanlage 9", ordner: "Fotos/Exposé", bezeichnung: "Exposé", art: "sonstige", datum: "2025-02-03" },
  { pfad: "Immobilien Investments/Mannheim/WEG.pdf", bereich: "hofmann", haus: "Augartenstraße 91", ordner: "Verwaltung WEG", art: "protokoll" },
  { pfad: "kaputt", bereich: "STIG Immobilien", haus: "x" },
  { pfad: "Gießen/Makler/Exposé.pdf", bereich: "stig", haus: "Westanlage 9", ordner: "doppelt" },
]);

describe("Sortierplan lesen", () => {
  test("gute Zeilen kommen an, kaputte und doppelte fallen heraus", () => {
    const { eintraege, verworfen } = leseSortierplan(plan);
    assert.equal(eintraege.length, 2);
    assert.equal(verworfen, 2);
    assert.equal(eintraege[0].ordner, "Fotos/Exposé");
  });

  test("kein JSON gibt einen verständlichen Fehler", () => {
    assert.throws(() => leseSortierplan("{nicht"), /kein gültiges JSON/);
    assert.throws(() => leseSortierplan("{}"), /Liste/);
  });

  test("ein unmögliches Datum wird verworfen, nicht geraten", () => {
    const { eintraege } = leseSortierplan(
      JSON.stringify([{ pfad: "a/b.pdf", bereich: "stig", haus: "Allgemein", ordner: "x", datum: "2026-02-31" }]),
    );
    assert.equal(eintraege[0].datum, null);
  });
});

describe("Pfade finden", () => {
  const index = new Map(leseSortierplan(plan).eintraege.map((e) => [e.pfad, e]));

  test("Umlaute aus macOS (zerlegt) passen", () => {
    const nfd = "Gießen/Makler/Exposé.pdf".normalize("NFD");
    assert.notEqual(nfd, "Gießen/Makler/Exposé.pdf");
    assert.ok(findeEintrag(index, nfd));
  });

  test("auch wenn der Ordner darüber gewählt wurde", () => {
    assert.ok(findeEintrag(index, "1 Projekte/Gießen/Makler/Exposé.pdf"));
    assert.ok(findeEintrag(index, "iCloud Drive/Finanzen/Immobilien Investments/Mannheim/WEG.pdf"));
  });

  test("was nicht im Plan steht, wird nicht übernommen", () => {
    assert.equal(findeEintrag(index, "Gießen/Makler/Privat.pdf"), null);
    assert.equal(findeEintrag(index, "Exposé.pdf"), null);
  });

  test("normalisierePfad zieht Schrägstriche und Leerraum zusammen", () => {
    assert.equal(normalisierePfad(" Gießen//Makler\\ x.pdf "), "Gießen/Makler/x.pdf");
  });
});

describe("Angabe je Datei (Server)", () => {
  test("Ordner wird wie jede Eingabe bereinigt", () => {
    const a = leseAngabe(JSON.stringify({ ordner: "../Mieter//Zimmer 5/", art: "mietvertrag", datum: "2026-04-01" }));
    assert.deepEqual(a, { ordner: "Mieter/Zimmer 5", bezeichnung: null, art: "mietvertrag", datum: "2026-04-01" });
  });

  test("eine unbekannte Art wird nicht übernommen", () => {
    assert.equal(leseAngabe(JSON.stringify({ ordner: "x", art: "geheim" }))?.art, null);
  });

  test("Unsinn ergibt keine Angabe -- dann gilt der Pfad wie bisher", () => {
    assert.equal(leseAngabe("kein json"), null);
    assert.equal(leseAngabe(null), null);
  });

  test("die Route nimmt den Ordner aus der Angabe, sonst aus dem Pfad", () => {
    const route = ohneKommentare(readFileSync(new URL("../app/api/akten/route.ts", import.meta.url), "utf8"));
    assert.match(route, /angabe \? angabe\.ordner : ordnerAusRelativpfad\(ziel, relativ\)/);
    assert.match(route, /dokumentdatum: angabe\?\.datum/);
  });

  test("der Plan bleibt im Browser -- kein Sortierplan im Repository", () => {
    const seite = readFileSync(new URL("../components/AktenImport.tsx", import.meta.url), "utf8");
    assert.doesNotMatch(seite, /localStorage|fetch\("\/api\/sortierplan/);
  });
});

describe("Große Dateien kommen durch den Proxy", () => {
  // Next.js puffert für proxy.ts nur bis zur eingestellten Grenze und
  // schneidet den Rest stillschweigend ab. Liegt sie unter der
  // Akten-Grenze, scheitert jede größere Datei mit 500.
  test("proxyClientMaxBodySize liegt über der Akten-Grenze", () => {
    const konfig = ohneKommentare(readFileSync(new URL("../next.config.ts", import.meta.url), "utf8"));
    const m = konfig.match(/proxyClientMaxBodySize:\s*"(\d+)mb"/);
    assert.ok(m, "proxyClientMaxBodySize fehlt in next.config.ts");
    const akten = readFileSync(new URL("../lib/akten.ts", import.meta.url), "utf8");
    const g = akten.match(/AKTEN_GRENZE_BYTES\s*=\s*(\d+)\s*\*\s*1024\s*\*\s*1024/);
    assert.ok(g);
    assert.ok(Number(m[1]) > Number(g[1]), `${m[1]} MB müssen über ${g[1]} MB liegen`);
  });
});
