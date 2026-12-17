import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { darf } from "../proxy";
import { neuerCode, normalisiereCode, pruefeEmail } from "../lib/mieterzugang";
import { einladungstext, TEXTE, waNummer } from "../lib/mietertexte";

/*
  Persönliche Einladung in den Mieterbereich (17.12.2026, db/050).

  Der Ablauf selbst (Einladung, Bestätigung, Sperre, Auszug) wurde gegen
  eine echte Datenbank im Browser durchgespielt. Hier stehen die Regeln,
  die ohne Datenbank prüfbar sind.
*/
const lies = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const sql = lies("../../db/050_mieter_einladung.sql");

describe("Der Code", () => {
  test("ist lesbar gegliedert und kommt durch die eigene Prüfung", () => {
    for (let i = 0; i < 200; i++) {
      const c = neuerCode();
      assert.match(c, /^[A-Z2-9]{4}-[A-Z2-9]{4}-[A-Z2-9]{4}$/);
      assert.doesNotMatch(c, /[01OIL]/);
      assert.equal(normalisiereCode(c.toLowerCase().replaceAll("-", " ")), c.replaceAll("-", ""));
    }
  });
  test("Unfug wird abgewiesen, ohne die Datenbank zu fragen", () => {
    for (const x of ["", "ungueltig", "ABCD-EFGH", "0000-0000-0000", "x".repeat(500)]) {
      assert.equal(normalisiereCode(x), null, x);
    }
  });
  test("gespeichert wird nur der Hash", () => {
    assert.match(sql, /code_hash\s+text NOT NULL UNIQUE/);
    assert.doesNotMatch(lies("../lib/mieterzugang.ts"), /console\.\w+\([^)]*\b(code|token)\b/);
  });
});

describe("E-Mail-Adresse", () => {
  test("wird vereinheitlicht", () => assert.equal(pruefeEmail("  Anna@Uni.DE "), "anna@uni.de"));
  test("mehrere Adressen oder Zeilenumbrüche kommen nicht durch", () => {
    for (const x of ["a@b", "a b@c.de", "a@b.de,c@d.de", "a@b.de\nBcc: x@y.de", "<a@b.de>"]) {
      assert.equal(pruefeEmail(x), null, x);
    }
  });
});

describe("Wer wohin darf", () => {
  test("ein Mieter darf melden, aber keine Zugänge verwalten", () => {
    assert.equal(darf("/api/mieter/meldung", "mieter", "POST"), true);
    for (const p of ["/api/mieterzugang", "/api/hausinfo", "/mieterzugang"]) {
      assert.equal(darf(p, "mieter", "GET"), false, p);
      assert.equal(darf(p, "mieter", "POST"), false, p);
    }
  });
  test("der Verwalter kommt auf die Übersicht", () => {
    assert.equal(darf("/mieterzugang", "verwalter", "GET"), true);
  });
  test("nur Verwalter verwalten", () => {
    assert.match(lies("../app/api/mieterzugang/route.ts"), /rolle !== "verwalter"/);
    assert.equal(lies("../app/api/hausinfo/route.ts").match(/rolle !== "verwalter"/g)?.length, 3);
  });
});

describe("Einlösen", () => {
  test("ein GET verbraucht keinen Link -- Virenscanner rufen Links selbst auf", () => {
    const r = lies("../app/mieter/einloesen/route.ts");
    const get = r.slice(r.indexOf("export async function GET"), r.indexOf("export async function POST"));
    assert.doesNotMatch(get, /loeseZugangEin/);
  });
  test("Umleitungen sind relativ", () => {
    // Hinter dem Proxy kennt die Anwendung ihre öffentliche Adresse nicht.
    assert.doesNotMatch(lies("../app/mieter/einloesen/route.ts"), /\.origin/);
  });
});

describe("Auszug und Sperre wirken sofort", () => {
  test("jeder Weg des Mieters prüft die Sitzung gegen die Datenbank", () => {
    assert.match(lies("../app/mieter/page.tsx"), /await mieterSitzung\(\)/);
    assert.match(lies("../app/api/mieter/meldung/route.ts"), /await mieterSitzung\(\)/);
    assert.match(lies("../app/mieter/dokument/[art]/route.ts"), /await sitzungGilt\(sitzung\)/);
    assert.match(lies("../app/api/dokumente/[id]/route.ts"), /await sitzungGilt\(sitzung\)/);
  });
});

describe("Texte", () => {
  test("Englisch ist vollständig", () => {
    for (const [k, v] of Object.entries(TEXTE.en)) assert.ok(v.length > 0, k);
  });
  test("die Nachricht trägt Link, Wohnung und Frist", () => {
    const a = { mieter: "Anna Beispiel", rufname: null, einheit: "Zimmer 3", objekt: "Haus", link: "https://x.de/e/A", tage: 14 };
    for (const t of [einladungstext(a, "de", "du"), einladungstext(a, "de", "sie"), einladungstext(a, "en", "du")]) {
      assert.ok(t.includes(a.link) && t.includes("Zimmer 3") && t.includes("14"), t);
    }
    assert.match(einladungstext(a, "de", "du"), /^Hallo Anna,/);
    assert.match(einladungstext(a, "de", "sie"), /^Guten Tag Anna Beispiel,/);
  });
  test("Telefonnummern für WhatsApp", () => {
    assert.equal(waNummer("+49 (0)151 507-22648"), "4915150722648");
    assert.equal(waNummer("0151 50722648"), "4915150722648");
    assert.equal(waNummer("0033612345678"), "33612345678");
    assert.equal(waNummer("folgt"), null);
    assert.equal(waNummer(null), null);
  });
});
