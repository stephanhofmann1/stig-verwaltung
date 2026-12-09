import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { erstabrufTage, startpunkt } from "../lib/imap";

/**
 * Wo der Mailabruf beginnt (lib/imap.ts, startpunkt, 09.12.2026).
 *
 * Anlass: Das GMX-Postfach der eGbR soll ins Portal. Ein erster Abruf ab
 * UID 0 hätte jede Mail der letzten Jahre zum Vorgang gemacht, und der
 * Agent hätte zu jeder alten Anfrage einen Entwurf geschrieben.
 */

const KASTEN = { uidValidity: 777, uidNext: 5001 };

describe("startpunkt", () => {
  test("erster Abruf: beim aktuellen Stand, nicht bei UID 0", () => {
    assert.deepEqual(startpunkt({ letzte_uid: 0, uidvalidity: null }, KASTEN), {
      ab: 5000,
      anlass: "erstabruf",
    });
  });

  test("erster Abruf mit Rückgriff: ab der ältesten Mail im Zeitraum", () => {
    assert.deepEqual(startpunkt({ letzte_uid: 0, uidvalidity: null }, KASTEN, 4990), {
      ab: 4989,
      anlass: "erstabruf",
    });
  });

  test("Rückgriff ohne Treffer: wie ohne Rückgriff", () => {
    assert.equal(startpunkt({ letzte_uid: 0, uidvalidity: null }, KASTEN, null).ab, 5000);
  });

  test("leeres Postfach: beginnt bei 0", () => {
    assert.equal(
      startpunkt({ letzte_uid: 0, uidvalidity: null }, { uidValidity: 1, uidNext: 1 }).ab,
      0,
    );
  });

  test("weiter, wo der letzte Lauf aufgehört hat", () => {
    assert.deepEqual(startpunkt({ letzte_uid: 4321, uidvalidity: 777 }, KASTEN), {
      ab: 4321,
      anlass: "fortsetzen",
    });
  });

  test("neue Gültigkeit beim Anbieter: neu ab dem aktuellen Stand", () => {
    assert.deepEqual(startpunkt({ letzte_uid: 4321, uidvalidity: 111 }, KASTEN), {
      ab: 5000,
      anlass: "gueltigkeit",
    });
  });

  test("schon einmal gelaufen, aber noch nichts gekommen: kein zweiter Erstabruf", () => {
    // Nach dem ersten Abruf ist die Gültigkeit gespeichert -- auch wenn
    // letzte_uid noch auf dem Startpunkt steht.
    assert.equal(startpunkt({ letzte_uid: 5000, uidvalidity: 777 }, KASTEN).anlass, "fortsetzen");
  });
});

describe("erstabrufTage", () => {
  test("leer oder 0: nur Neues", () => {
    assert.equal(erstabrufTage(undefined), 0);
    assert.equal(erstabrufTage(""), 0);
    assert.equal(erstabrufTage("0"), 0);
  });

  test("eine Zahl gilt, höchstens 60", () => {
    assert.equal(erstabrufTage("7"), 7);
    assert.equal(erstabrufTage("365"), 60);
  });

  test("Unsinn gilt als nichts", () => {
    assert.equal(erstabrufTage("sieben"), 0);
    assert.equal(erstabrufTage("-3"), 0);
  });
});
