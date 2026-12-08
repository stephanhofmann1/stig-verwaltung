import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { EINNAHME_ARTEN, istEinnahmeArt, belegfrei } from "../lib/einnahmeart";

const lies = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

describe("Doppelt gelieferte Kontoumsätze", () => {
  // Am 07.12.2026 standen rund 80 Bewegungen doppelt in der Datenbank,
  // einmal per CSV, einmal per FinTS. Jede Einlieferung muss am Ende ihrer
  // Transaktion aussortieren, was sie gerade doppelt angelegt hat.
  for (const datei of [
    "../app/api/zahlungen/import/route.ts",
    "../lib/fints/holen.ts",
    "../lib/fints/interaktiv.ts",
  ]) {
    test(`${datei} streicht Dubletten in derselben Transaktion`, () => {
      const s = lies(datei);
      const einfuegen = s.indexOf("INSERT INTO buchung");
      const streichen = s.indexOf("streicheDubletten(c)");
      assert.ok(einfuegen > 0, "kein INSERT gefunden");
      assert.ok(streichen > einfuegen, "streicheDubletten(c) fehlt nach dem INSERT");
    });
  }

  test("Die Regel steht in der Datenbank und vergleicht nur verschiedene Lieferungen", () => {
    const m = lies("../../db/045_dubletten_und_einordnung.sql");
    assert.match(m, /CREATE OR REPLACE FUNCTION doppelte_buchungen/);
    assert.match(m, /a\.importiert_am <> n\.importiert_am/);
    assert.match(m, /REVOKE ALL ON FUNCTION bereinige_doppelbuchungen\(boolean\) FROM PUBLIC/);
  });

  test("streicheDubletten nimmt nur Paare ab dem Beginn der eigenen Transaktion", () => {
    assert.match(lies("../lib/dubletten.ts"), /doppelte_buchungen\(now\(\)\)/);
  });
});

describe("Eingänge, die keine Miete sind", () => {
  test("Arten stimmen mit der Prüfbedingung der Datenbank überein", () => {
    // Die jüngste Fassung der CHECK-Bedingung steht in db/047.
    const m = lies("../../db/047_miethistorie_belege.sql");
    for (const art of Object.keys(EINNAHME_ARTEN)) {
      assert.ok(m.includes(`'${art}'`), `${art} fehlt in der CHECK-Bedingung`);
    }
  });

  test("istEinnahmeArt und belegfrei", () => {
    assert.equal(istEinnahmeArt("kaution"), true);
    assert.equal(istEinnahmeArt("miete"), false);
    assert.equal(istEinnahmeArt(undefined), false);
    assert.equal(istEinnahmeArt("toString"), false);
    assert.equal(belegfrei("kaution"), true);
    assert.equal(belegfrei("erstattung"), false);
    assert.equal(belegfrei("sonstiges"), false);
  });

  // Ein eingeordneter Eingang darf nirgends mehr als "offen" zählen --
  // sonst bleibt die Mahnfreigabe gesperrt und das Cockpit zählt ihn mit.
  for (const datei of [
    "../lib/zuordnung.ts",
    "../lib/mahnfreigabe.ts",
    "../lib/kennzahlen.ts",
    "../lib/lagebericht.ts",
    "../app/zahlungen/page.tsx",
  ]) {
    test(`${datei} lässt eingeordnete Eingänge aus`, () => {
      assert.match(lies(datei), /einnahme_art IS NULL/);
    });
  }
});

describe("Steuerjournal kennzeichnet Eingänge ohne Mietbezug", () => {
  test("einnahme_art landet im Hinweis", () => {
    const s = lies("../lib/steuerpaket.ts");
    assert.match(s, /b\.einnahme_art, b\.einnahme_vermerk/);
    assert.match(s, /z\.einnahme_hinweis/);
  });
});
