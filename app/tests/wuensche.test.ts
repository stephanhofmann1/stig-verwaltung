import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { bewertePruefung, issueText, statusAus, zweigFuer, type PrStand } from "../lib/wuensche";

/**
 * Wünsche an die Weiterentwicklung (lib/wuensche.ts,
 * .github/workflows/ki-wunsch.yml). Der Kern: Nichts geht ohne grüne
 * Prüfung und ohne Klick live.
 */

const pr = (p: Partial<PrStand>): PrStand => ({
  nummer: 1, url: "", offen: true, zusammengefuehrt: false, sha: "abc", pruefung: "gruen", ...p,
});

describe("Prüfläufe", () => {
  test("grün nur, wenn es Läufe gibt und alle gut ausgingen", () => {
    assert.equal(bewertePruefung([]), "keine");
    assert.equal(bewertePruefung([{ status: "in_progress", conclusion: null }]), "laeuft");
    assert.equal(bewertePruefung([{ status: "completed", conclusion: "success" }, { status: "completed", conclusion: "skipped" }]), "gruen");
    assert.equal(bewertePruefung([{ status: "completed", conclusion: "success" }, { status: "completed", conclusion: "failure" }]), "rot");
  });
});

describe("Status", () => {
  test("ohne Pull Request arbeitet die KI noch", () => {
    assert.equal(statusAus(null, "in_arbeit"), "in_arbeit");
  });
  test("offen heißt: bereit zum Übernehmen", () => {
    assert.equal(statusAus(pr({}), "in_arbeit"), "zur_pruefung");
  });
  test("zusammengeführt heißt übernommen, geschlossen heißt verworfen", () => {
    assert.equal(statusAus(pr({ offen: false, zusammengefuehrt: true }), "zur_pruefung"), "uebernommen");
    assert.equal(statusAus(pr({ offen: false }), "zur_pruefung"), "verworfen");
  });
  test("eine Entscheidung im Portal bleibt stehen", () => {
    assert.equal(statusAus(pr({}), "verworfen"), "verworfen");
  });
});

describe("Übernehmen nur bei grüner Prüfung", () => {
  const lib = readFileSync(new URL("../lib/wuensche.ts", import.meta.url), "utf8");
  test("uebernimm prüft vor dem Zusammenführen", () => {
    const a = lib.indexOf('pr.pruefung !== "gruen"');
    const b = lib.indexOf("/merge`");
    assert.ok(a > 0 && b > a, "die Prüfung steht vor dem Zusammenführen");
  });
  test("zusammengeführt wird genau der geprüfte Stand", () => {
    assert.match(lib, /sha: pr\.sha/);
  });
});

describe("Der Lauf bei GitHub", () => {
  const yml = readFileSync(new URL("../../.github/workflows/ki-wunsch.yml", import.meta.url), "utf8");

  test("nur der Besitzer löst ihn aus", () => {
    assert.match(yml, /github\.event\.sender\.login == github\.repository_owner/);
  });

  test("er öffnet einen Pull Request und führt nicht selbst zusammen", () => {
    assert.match(yml, /gh pr create/);
    assert.doesNotMatch(yml, /gh pr merge|--admin/);
  });

  test("er arbeitet auf dem Zweig, den das Portal sucht", () => {
    assert.match(yml, /ZWEIG: ki-wunsch\/\$\{\{ github\.event\.issue\.number \}\}/);
    assert.equal(zweigFuer(42), "ki-wunsch/42");
  });

  test("Migrationen werden nur ergänzt", () => {
    assert.match(yml, /Nie eine bestehende ändern/);
    assert.match(issueText("x".repeat(20), "Stephan"), /nie eine bestehende ändern/);
  });
});
