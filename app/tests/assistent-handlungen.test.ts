import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fuehreAus } from "../lib/assistent";
import {
  antwortWeg,
  deutschesDatum,
  handlungGesperrt,
  HOECHSTENS_HANDLUNGEN,
  imRahmen,
  neuerKontext,
  pruefeFristdatum,
  type Antwortlage,
} from "../lib/assistent-handlungen";

/**
 * Was der Assistent auf Auftrag tun darf (lib/assistent-handlungen.ts,
 * 09.12.2026).
 *
 * Geprueft wird ohne Datenbank, was die Zusagen der Datei traegt:
 *   - Es gibt dort keinen Versandweg.
 *   - Nur die Verwaltung handelt, und hoechstens HOECHSTENS_HANDLUNGEN mal
 *     je Antwort.
 *   - Derselbe Auftrag legt nichts doppelt an.
 *   - Heikle, gesperrte und erledigte Vorgaenge bekommen keinen Text.
 *   - Eine Frist in der Vergangenheit wird nicht eingetragen.
 */

const quelle = readFileSync(new URL("../lib/assistent-handlungen.ts", import.meta.url), "utf8");
const code = quelle
  .split("\n")
  .filter((z) => !/^\s*(\*|\/\/|\/\*)/.test(z))
  .join("\n");

describe("Nichts verlaesst das Haus", () => {
  test("kein Versandweg wird eingebunden", () => {
    assert.doesNotMatch(code, /from "\.\/versand"/);
    assert.doesNotMatch(code, /from "\.\/letterxpress"/);
    assert.doesNotMatch(code, /nodemailer|resend/i);
  });

  test("kein Aufruf, der sendet oder einen Brief uebermittelt", () => {
    assert.doesNotMatch(code, /\bsendeEntwurf\s*\(/);
    assert.doesNotMatch(code, /\bversende\s*\(/);
    assert.doesNotMatch(code, /\bprobelauf\s*\(/);
  });

  test("kein Geld: keine Zahlungen, keine Sollstellungen", () => {
    assert.doesNotMatch(code, /\b(zahlung|sollstellung|mahnstufe)\b/i);
  });

  test("ein Entwurf entsteht nur mit status 'entwurf'", () => {
    const einfuegen = code.match(/INSERT INTO nachricht[\s\S]*?RETURNING id/g) ?? [];
    assert.ok(einfuegen.length >= 1);
    for (const e of einfuegen) assert.match(e, /'entwurf'/);
  });
});

describe("Wer handeln darf", () => {
  test("ohne Kontext: nur nachschlagen", () => {
    assert.match(handlungGesperrt(undefined) ?? "", /nur nachschlagen/);
  });

  test("Lesezugang: nur nachschlagen", () => {
    assert.match(handlungGesperrt(neuerKontext("Igor", false)) ?? "", /nur nachschlagen/);
  });

  test("Verwaltung: ja", () => {
    assert.equal(handlungGesperrt(neuerKontext("Stephan", true)), null);
  });

  test("nach der Obergrenze ist Schluss", () => {
    const k = neuerKontext("Stephan", true);
    for (let i = 0; i < HOECHSTENS_HANDLUNGEN; i++) {
      k.aktionen.push({ art: "frist", titel: `F${i}`, hinweis: "", link: "/cockpit" });
    }
    assert.match(handlungGesperrt(k) ?? "", /höchstens/);
  });

  test("ein Lesezugang loest ueber fuehreAus nichts aus -- schon vor jeder Abfrage", async () => {
    const r = (await fuehreAus(
      "frist_anlegen",
      { bezeichnung: "x", datum: "2099-01-01" },
      [],
      neuerKontext("Igor", false),
    )) as { fehler?: string };
    assert.match(r.fehler ?? "", /nur nachschlagen/);
  });

  test("ohne Kontext loest fuehreAus nichts aus", async () => {
    const r = (await fuehreAus("vorgang_anlegen", { betreff: "x", kategorie: "sonstige" }, [])) as {
      fehler?: string;
    };
    assert.match(r.fehler ?? "", /nur nachschlagen/);
  });
});

describe("imRahmen: kein doppeltes Anlegen", () => {
  test("derselbe Auftrag laeuft einmal, auch mit anderer Reihenfolge der Felder", async () => {
    const k = neuerKontext("Stephan", true);
    let laeufe = 0;
    const ausfuehren = async () => {
      laeufe++;
      return { ok: true, nummer: 12 };
    };
    const a = await imRahmen("frist_anlegen", { bezeichnung: "A", datum: "2099-01-01" }, k, ausfuehren);
    const b = (await imRahmen(
      "frist_anlegen",
      { datum: "2099-01-01", bezeichnung: "A" },
      k,
      ausfuehren,
    )) as { schon_erledigt?: boolean; ergebnis?: unknown };
    assert.equal(laeufe, 1);
    assert.deepEqual(a, { ok: true, nummer: 12 });
    assert.equal(b.schon_erledigt, true);
    assert.deepEqual(b.ergebnis, { ok: true, nummer: 12 });
  });

  test("ein anderer Auftrag laeuft", async () => {
    const k = neuerKontext("Stephan", true);
    let laeufe = 0;
    const ausfuehren = async () => ({ ok: true, n: ++laeufe });
    await imRahmen("frist_anlegen", { bezeichnung: "A", datum: "2099-01-01" }, k, ausfuehren);
    await imRahmen("frist_anlegen", { bezeichnung: "B", datum: "2099-01-01" }, k, ausfuehren);
    assert.equal(laeufe, 2);
  });

  test("gesperrt: die Handlung wird gar nicht erst aufgerufen", async () => {
    let gerufen = false;
    const r = (await imRahmen("vorgang_anlegen", {}, neuerKontext("Igor", false), async () => {
      gerufen = true;
      return {};
    })) as { fehler?: string };
    assert.equal(gerufen, false);
    assert.ok(r.fehler);
  });
});

describe("antwortWeg: wie eine Antwort entsteht", () => {
  const LAGE: Antwortlage = {
    heikel: false,
    kategorie: "handwerker",
    status: "offen",
    ohne_antwort_grund: null,
    hat_eingang: true,
    entwurf_id: null,
  };

  test("heikel markiert: kein Text", () => {
    const w = antwortWeg({ ...LAGE, heikel: true }, "zusagen", "");
    assert.equal(w.weg, "nein");
  });

  for (const kategorie of ["mahnwesen", "behoerde"]) {
    test(`${kategorie}: kein Text, auch ohne Markierung`, () => {
      assert.equal(antwortWeg({ ...LAGE, kategorie }, "zusagen", "Text").weg, "nein");
    });
  }

  test("Werbung: keine Antwort", () => {
    assert.equal(antwortWeg({ ...LAGE, kategorie: "werbung" }, "", "").weg, "nein");
  });

  test("vermerkt 'ohne Antwort': keine Antwort, mit Grund", () => {
    const w = antwortWeg({ ...LAGE, ohne_antwort_grund: "erledigt telefonisch" }, "x", "");
    assert.equal(w.weg, "nein");
    if (w.weg === "nein") assert.match(w.grund, /telefonisch/);
  });

  test("erledigt: erst wieder oeffnen", () => {
    assert.equal(antwortWeg({ ...LAGE, status: "erledigt" }, "x", "").weg, "nein");
  });

  test("Entwurf da und Auftrag: neu fassen, die alte Fassung bleibt", () => {
    const w = antwortWeg({ ...LAGE, entwurf_id: "n-1" }, "kuerzer", "");
    assert.deepEqual(w, { weg: "neu_fassen", nachricht_id: "n-1" });
  });

  test("Entwurf da, aber kein Auftrag: nachfragen statt doppelt schreiben", () => {
    assert.equal(antwortWeg({ ...LAGE, entwurf_id: "n-1" }, "", "").weg, "nein");
  });

  test("Eingang ohne Entwurf: der Agent schreibt mit allen Weisungen", () => {
    assert.deepEqual(antwortWeg(LAGE, "", ""), { weg: "agent" });
  });

  test("kein Eingang, aber Text: der Text wird der Entwurf", () => {
    assert.deepEqual(antwortWeg({ ...LAGE, hat_eingang: false }, "", "Guten Tag …"), {
      weg: "selbst_schreiben",
    });
  });

  test("kein Eingang, kein Text: nachfragen", () => {
    assert.equal(antwortWeg({ ...LAGE, hat_eingang: false }, "", "").weg, "nein");
  });
});

describe("pruefeFristdatum", () => {
  const HEUTE = new Date("2026-12-09T10:00:00Z");

  test("nur JJJJ-MM-TT", () => {
    assert.match(pruefeFristdatum("09.12.2026", HEUTE) ?? "", /JJJJ-MM-TT/);
  });

  test("den 30. Februar gibt es nicht", () => {
    assert.match(pruefeFristdatum("2027-02-30", HEUTE) ?? "", /gibt es nicht/);
  });

  test("gestern ist zu spaet", () => {
    assert.match(pruefeFristdatum("2026-12-08", HEUTE) ?? "", /Vergangenheit/);
  });

  test("heute und spaeter gehen", () => {
    assert.equal(pruefeFristdatum("2026-12-09", HEUTE), null);
    assert.equal(pruefeFristdatum("2027-01-15", HEUTE), null);
  });

  test("es gilt der Tag in Deutschland, nicht in UTC", () => {
    // 09.12. 23:30 in Berlin ist in UTC noch der 09.12. -- und 10.12. 00:30
    // in Berlin ist in UTC noch der 09.12. Massgeblich ist Berlin.
    const spaet = new Date("2026-12-09T23:30:00Z"); // Berlin: 10.12., 00:30
    assert.match(pruefeFristdatum("2026-12-09", spaet) ?? "", /Vergangenheit/);
  });

  test("deutsches Datum", () => {
    assert.equal(deutschesDatum("2026-12-24"), "24.12.2026");
  });
});
