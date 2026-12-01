import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { EINSTELLUNGEN, pruefeWert } from "../lib/einstellungen";

/**
 * Systemeinstellungen (lib/einstellungen.ts, db/040).
 *
 * Die Werte aus der Datenbank werden über process.env gelegt. Das trägt
 * nur, wenn kein Code einen dieser Werte beim Laden der Datei festhält --
 * sonst gilt eine Änderung erst nach dem nächsten Neustart, und niemand
 * merkt, warum der neue Absender nicht ankommt.
 */

const APP = join(import.meta.dirname, "..");

function quelltexte(): Array<{ pfad: string; text: string }> {
  const aus: Array<{ pfad: string; text: string }> = [];
  const lauf = (d: string) => {
    for (const n of readdirSync(d)) {
      if (n === "node_modules" || n === ".next" || n === "tests") continue;
      const p = join(d, n);
      if (statSync(p).isDirectory()) lauf(p);
      else if (/\.(ts|tsx)$/.test(n)) aus.push({ pfad: p.slice(APP.length + 1), text: readFileSync(p, "utf8") });
    }
  };
  lauf(join(APP, "lib"));
  lauf(join(APP, "app"));
  return aus;
}

describe("Kein Wert wird beim Laden festgehalten", () => {
  for (const e of EINSTELLUNGEN) {
    test(`${e.schluessel} wird bei jedem Aufruf gelesen`, () => {
      const muster = new RegExp(`^(?:export\\s+)?const\\s+\\w+\\s*(?::[^=]+)?=\\s*process\\.env\\.${e.schluessel}\\b`, "m");
      const treffer = quelltexte().filter((q) => muster.test(q.text)).map((q) => q.pfad);
      assert.deepEqual(treffer, [], `${e.schluessel} wird auf oberster Ebene festgehalten in: ${treffer.join(", ")}`);
    });
  }
});

describe("Was nie in die Tabelle darf", () => {
  test("Datenbank, Sitzung und Hauptschlüssel stehen nicht in der Liste", () => {
    const namen = EINSTELLUNGEN.map((e) => e.schluessel);
    for (const tabu of [
      "DATABASE_URL",
      "DB_PASSWORT",
      "APP_DB_PASSWORT",
      "SITZUNG_GEHEIMNIS",
      "FINTS_SCHLUESSEL",
      "EINGANG_SCHLUESSEL",
      "AUFGABEN_SCHLUESSEL",
    ]) {
      assert.ok(!namen.includes(tabu), `${tabu} gehört nicht in die Verwaltung`);
    }
  });

  test("Passwörter und Schlüssel sind als geheim markiert", () => {
    for (const e of EINSTELLUNGEN) {
      if (/PASSWORT|API_KEY|TOKEN/.test(e.schluessel)) assert.equal(e.art, "geheim", e.schluessel);
    }
  });

  test("das Protokoll hat keine Spalte für den Wert", () => {
    const sql = readFileSync(join(APP, "..", "db", "040_einstellungen.sql"), "utf8");
    const block = sql.slice(sql.indexOf("CREATE TABLE IF NOT EXISTS systemeinstellung_protokoll"));
    assert.doesNotMatch(block.slice(0, block.indexOf(");")), /\bwert\b/);
  });

  test("geheime Werte gehen nicht an den Browser", () => {
    const lib = readFileSync(join(APP, "lib", "einstellungen.ts"), "utf8");
    assert.match(lib, /const wert = geheim \? null/);
  });
});

describe("Prüfen", () => {
  const e = (art: "text" | "email" | "emails" | "zahl" | "geheim") => ({
    schluessel: "X", gruppe: "", label: "", beschreibung: "", art,
  });

  test("Zahlen nur aus Ziffern", () => {
    assert.equal(pruefeWert(e("zahl"), "993").ok, true);
    assert.equal(pruefeWert(e("zahl"), "993a").ok, false);
  });

  test("Adresslisten werden geprüft und vereinheitlicht", () => {
    const r = pruefeWert(e("emails"), "a@b.de; c@d.de  e@f.de");
    assert.deepEqual(r, { ok: true, wert: "a@b.de,c@d.de,e@f.de" });
    assert.equal(pruefeWert(e("emails"), "a@b.de, kaputt").ok, false);
  });

  test("leer wird nicht gespeichert -- dafür gibt es Entfernen", () => {
    assert.equal(pruefeWert(e("text"), "   ").ok, false);
  });

  test("Steuerzeichen fallen weg", () => {
    assert.deepEqual(pruefeWert(e("text"), "STIG\u0000 Immobilien\n"), { ok: true, wert: "STIG Immobilien" });
  });
});

describe("Wer ändern darf", () => {
  test("die Route verlangt Verwalter und Betreiber", () => {
    const route = readFileSync(join(APP, "app", "api", "einstellungen", "route.ts"), "utf8");
    assert.match(route, /rolle !== "verwalter"/);
    assert.match(route, /istBetreiber\(\)/);
  });

  test("der Start liest die Werte, bevor Anfragen kommen", () => {
    const inst = readFileSync(join(APP, "instrumentation.ts"), "utf8");
    assert.match(inst, /export async function register/);
    assert.match(inst, /ladeInsUmfeld/);
  });
});
