import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/**
 * Tests der Berichtigung eines Belegs (PATCH /api/belege/<id>).
 *
 * Geprüft wird am Quelltext, wie bei den anderen Routen: Die Route
 * braucht eine Datenbank. Gesichert werden die Eigenschaften, die beim
 * Umbauen leicht verloren gehen.
 *
 * Anlass (09.12.2026): Ein Kassenbon über 62,68 € stand als 62,08 € in
 * den Büchern und galt deshalb als "außerhalb der Konten bezahlt". Es
 * gab keinen Weg, das zu berichtigen, ohne den Beleg doppelt anzulegen.
 */

const route = readFileSync(
  new URL("../app/api/belege/[id]/route.ts", import.meta.url),
  "utf8",
);

describe("Berichtigen eines Belegs", () => {
  test("nur Verwaltung darf ändern", () => {
    assert.match(route, /export async function PATCH/);
    assert.match(route, /angemeldeteSitzung\(\)/);
    assert.match(route, /rolle === "mieter"/);
    assert.match(route, /rolle === "lesen"/);
  });

  test("die Kostenart kommt nur aus der bekannten Liste", () => {
    assert.match(route, /pruefeKostenart\(roh\.kostenart\)/);
    assert.match(route, /Unbekannte Kostenart/);
  });

  test("Anschaffung macht den Beleg zum Anlagegut", () => {
    assert.match(route, /art\.schluessel === "anschaffung" \? true : null/);
  });

  test("bezahlt_ausserhalb lässt sich setzen und wieder löschen", () => {
    assert.match(route, /"bezahlt_ausserhalb" in roh/);
    assert.match(route, /w === null \? null/);
  });

  test("Betrag nur positiv, Datum nur als JJJJ-MM-TT", () => {
    assert.match(route, /b > 0/);
    assert.match(route, /\^\\d\{4\}-\\d\{2\}-\\d\{2\}\$/);
  });

  test("Datei, Ablage und Zuordnungen bleiben unberührt", () => {
    assert.doesNotMatch(route, /ablage_pfad\s*=/);
    assert.doesNotMatch(route, /dateiname\s*=/);
    assert.doesNotMatch(route, /belegbuchung/);
    assert.doesNotMatch(route, /DELETE/);
  });

  test("nur eine einzige UPDATE-Anweisung, gebunden an die ID", () => {
    assert.match(route, /UPDATE beleg SET \$\{setzen\.join\(", "\)\} WHERE id = \$1/);
    assert.match(route, /UUID\.test\(id\)/);
  });
});
