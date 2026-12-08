import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { planeMonate, type Anpassung, type Vertrag } from "../lib/sollstellung";

const v = (x: Partial<Vertrag>): Vertrag => ({
  id: "mv", beginn: "2007-06-15", ende: null, kaltmiete: "630", nebenkosten: "70",
  moeblierung: null, gesamtmiete: null, abrechnung_ab: "2025-01-01",
  kontakt_name: "N", einheit: "W", ...x,
});
const a = (gilt_ab: string, kalt: string, nk: string, grund = "mieterhoehung"): Anpassung => ({
  mietverhaeltnis_id: "mv", gilt_ab, kaltmiete: kalt, nebenkosten: nk,
  moeblierung: null, gesamtmiete: null, grund,
});
const bis = (m: string) => new Date(m + "T00:00:00Z");

describe("Miethistorie: was Monat für Monat zu stellen ist", () => {
  test("vor der Erhöhung der Vertragsbetrag, danach der neue", () => {
    const plan = planeMonate(v({}), [a("2007-06-15", "550", "70", "vertrag"), a("2025-05-01", "630", "70")], bis("2025-07-01"));
    assert.deepEqual(plan.map((m) => [m.monat, m.betrag]), [
      ["2025-01-01", 620], ["2025-02-01", 620], ["2025-03-01", 620], ["2025-04-01", 620],
      ["2025-05-01", 700], ["2025-06-01", 700], ["2025-07-01", 700],
    ]);
  });

  test("abrechnung_ab: nichts vor der Übernahme", () => {
    const plan = planeMonate(v({}), [], bis("2025-02-01"));
    assert.equal(plan[0].monat, "2025-01-01");
    assert.equal(plan.length, 2);
  });

  test("Ende im Monat: anteilig, danach nichts", () => {
    const plan = planeMonate(v({ ende: "2026-08-15", abrechnung_ab: "2026-07-01" }), [], bis("2026-10-01"));
    assert.deepEqual(plan.map((m) => m.monat), ["2026-07-01", "2026-08-01"]);
    assert.ok(plan[1].betrag < 700 && plan[1].notiz?.startsWith("Anteilig"));
  });
});

describe("Berichtigen fasst Bezahltes nicht an", () => {
  const s = readFileSync(new URL("../lib/mietverlauf.ts", import.meta.url), "utf8");
  test("Kürzung unter das Bezahlte: ohne Freigabe Konflikt, nicht Änderung", () => {
    assert.match(s, /if \(bezahlt > soll\.betrag \+ 0\.005\) \{\s*if \(!optionen\.freigeben\) \{\s*ergebnis\.konflikte\.push/);
  });
  test("Entfernt wird ohne Freigabe nur, worauf nichts bezahlt ist", () => {
    assert.match(s, /if \(Number\(s\.bezahlt\) > 0\.005\) \{\s*if \(!optionen\.freigeben\) \{\s*ergebnis\.konflikte\.push/);
  });
  test("Die alte Zahl bleibt in der Notiz", () => {
    assert.match(s, /vorher \$\{alt\.toFixed\(2\)/);
  });
});

describe("Überzahlung freigeben", () => {
  const s = readFileSync(new URL("../lib/mietverlauf.ts", import.meta.url), "utf8");
  test("nur auf ausdrücklichen Wunsch", () => {
    assert.match(s, /if \(!optionen\.freigeben\) \{/);
    const r = readFileSync(new URL("../app/api/mietanpassung/route.ts", import.meta.url), "utf8");
    assert.match(r, /freigeben: b\?\.ueberzahlung_freigeben === true/);
  });
  test("jüngste Buchung zuerst, Geld bleibt an der Buchung", () => {
    assert.match(s, /ORDER BY b\.buchungstag DESC, b\.id DESC/);
    assert.doesNotMatch(s, /DELETE FROM buchung/);
  });
});

describe("Vorschläge verteilen nur den Rest einer Zahlung", () => {
  test("offeneBuchungen liefert den nicht zugeordneten Rest als betrag", () => {
    const s = readFileSync(new URL("../lib/zuordnung.ts", import.meta.url), "utf8");
    assert.match(s, /\(b\.betrag - COALESCE\(\s*\(SELECT sum\(z\.betrag\) FROM zuordnung z WHERE z\.buchung_id = b\.id\), 0\)\)::text AS betrag/);
  });
});
