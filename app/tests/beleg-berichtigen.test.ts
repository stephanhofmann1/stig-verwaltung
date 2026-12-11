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

const liste = readFileSync(new URL("../app/api/belege/route.ts", import.meta.url), "utf8");

describe("Belege finden, um sie zu berichtigen", () => {
  test("GET ?suche= durchsucht Aussteller, Belegnummer, Dateiname und Betrag", () => {
    assert.match(liste, /searchParams\.get\("suche"\)/);
    assert.match(liste, /bg\.aussteller ILIKE \$1 OR bg\.belegnummer ILIKE \$1/);
    assert.match(liste, /abs\(bg\.betrag_brutto - \$2::numeric\) < 0\.005/);
  });

  test("die Suche zeigt auch außerhalb bezahlte Belege und ändert nichts", () => {
    assert.match(liste, /bg\.bezahlt_ausserhalb/);
    const get = liste.slice(liste.indexOf("export async function GET"), liste.indexOf("export async function POST"));
    assert.doesNotMatch(get, /UPDATE|INSERT|DELETE/);
  });

  test("ohne Suche bleibt es bei den Vorschlägen", () => {
    assert.match(liste, /if \(!suche\) \{\s*return NextResponse\.json\(\{ vorschlaege: await schlageBelegeVor\(\) \}\);/);
  });
});

describe("Offene Belege auflisten (12.12.2026)", () => {
  const route = readFileSync(new URL("../app/api/belege/route.ts", import.meta.url), "utf8");
  test("?offen=1 liefert Belege ohne Betrag oder mit Rest", () => {
    assert.match(route, /searchParams\.get\("offen"\) === "1"/);
    assert.match(route, /bg\.betrag_brutto IS NULL/);
    assert.match(route, /bg\.bezahlt_ausserhalb IS NULL/);
  });
});

describe("Außerhalb bezahlt zählt nur den Rest (12.12.2026)", () => {
  const paket = readFileSync(new URL("../lib/steuerpaket.ts", import.meta.url), "utf8");
  test("Anzahlung über das Konto wird abgezogen", () => {
    assert.match(paket, /AS rest/);
    assert.match(paket, /betrag: r\.rest \?\? r\.betrag_brutto/);
  });
});
