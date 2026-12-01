import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  aktenPfad,
  baueBaum,
  brotkrumen,
  GRUNDORDNER,
  MAX_STUFEN,
  normalisiereOrdner,
  ordnerAusRelativpfad,
  pruefeAktendatei,
  suchbegriff,
} from "../lib/akten";

/**
 * Die Akten (lib/akten.ts, db/038). Geprüft wird, was ohne Datenbank
 * prüfbar ist und teuer wird, wenn es falsch ist: Ordnerpfade aus fremden
 * Eingaben, Dateitypen, der Baum.
 */

const bytes = (...b: number[]) => new Uint8Array([...b, ...new Array(20).fill(0x20)]);
const text = (s: string) => new TextEncoder().encode(s);

describe("Ordnerpfade", () => {
  test("Stufen werden getrennt, gesäubert und gekürzt", () => {
    assert.equal(normalisiereOrdner("  Behörden & Steuern / Finanzamt  "), "Behörden & Steuern/Finanzamt");
    assert.equal(normalisiereOrdner("a//b///c"), "a/b/c");
    assert.equal(normalisiereOrdner("a\\b"), "a/b");
    assert.equal(normalisiereOrdner(""), "");
    assert.equal(normalisiereOrdner(null), "");
  });

  test(".. und . sind keine Ordner", () => {
    assert.equal(normalisiereOrdner("../../etc/passwd"), "etc/passwd");
    assert.equal(normalisiereOrdner("a/./b/.."), "a/b");
  });

  test("Steuerzeichen fallen weg", () => {
    assert.equal(normalisiereOrdner("Ver\u0000träge\n"), "Verträge");
  });

  test("zu tiefe Pfade werden zusammengezogen, nicht abgeschnitten", () => {
    const tief = Array.from({ length: 12 }, (_, i) => `s${i}`).join("/");
    const n = normalisiereOrdner(tief);
    assert.equal(n.split("/").length, MAX_STUFEN);
    assert.match(n, /s7 – s8 – s9 – s10 – s11$/);
  });

  test("Ordner-Upload: der relative Pfad ohne Dateiname unter dem Ziel", () => {
    assert.equal(ordnerAusRelativpfad("Verträge", "Gewerbe/Mincheva/vertrag.pdf"), "Verträge/Gewerbe/Mincheva");
    assert.equal(ordnerAusRelativpfad("", "vertrag.pdf"), "");
    assert.equal(ordnerAusRelativpfad("Mieter", "../x/y.pdf"), "Mieter/x");
  });

  test("Brotkrumen", () => {
    assert.deepEqual(brotkrumen("a/b"), [
      { name: "a", pfad: "a" },
      { name: "b", pfad: "a/b" },
    ]);
  });

  test("die Migration hält dieselbe Grenze wie der Code", () => {
    const sql = readFileSync(new URL("../../db/038_akten.sql", import.meta.url), "utf8");
    assert.match(sql, new RegExp(`cardinality\\(string_to_array\\(ordner, '/'\\)\\) <= ${MAX_STUFEN}`));
  });
});

describe("Was in die Akten darf", () => {
  test("PDF und Bilder am Inhalt", () => {
    const pdf = pruefeAktendatei(bytes(0x25, 0x50, 0x44, 0x46, 0x2d), "x.bin");
    assert.equal(pdf.ok && pdf.mime, "application/pdf");
  });

  test("Word und Excel nur als ZIP mit passender Endung", () => {
    const zip = bytes(0x50, 0x4b, 0x03, 0x04);
    const w = pruefeAktendatei(zip, "Mietvertrag.docx");
    assert.equal(w.ok && w.endung, ".docx");
    const x = pruefeAktendatei(zip, "Liste.xlsx");
    assert.equal(x.ok && x.endung, ".xlsx");
    assert.equal(pruefeAktendatei(zip, "archiv.zip").ok, false);
  });

  test("Text nur, wenn es Text ist", () => {
    assert.equal(pruefeAktendatei(text("Zählerstand 1234"), "notiz.txt").ok, true);
    assert.equal(pruefeAktendatei(new Uint8Array([0x41, 0x00, 0x42, 0x43]), "x.txt").ok, false);
  });

  test("leer und unbekannt werden abgewiesen, Pages mit Hinweis", () => {
    assert.equal(pruefeAktendatei(new Uint8Array(), "x.pdf").ok, false);
    const p = pruefeAktendatei(bytes(0x01, 0x02, 0x03), "Vertrag.pages");
    assert.equal(p.ok, false);
    assert.match(!p.ok ? p.fehler : "", /als PDF exportieren/);
  });

  test("der Pfad auf der Platte entsteht nur aus Hash, Endung und Monat", () => {
    assert.match(aktenPfad("a".repeat(24), ".docx", "2026-12"), /2026-12\/a{24}\.docx$/);
    assert.throws(() => aktenPfad("../x", ".pdf", "2026-12"));
    assert.throws(() => aktenPfad("a".repeat(24), ".exe", "2026-12"));
    assert.throws(() => aktenPfad("a".repeat(24), ".pdf", "../.."));
  });
});

describe("Der Baum", () => {
  test("die Grundordner stehen immer da, in fester Reihenfolge, zuerst", () => {
    const b = baueBaum([{ ordner: "Archiv", anzahl: 2 }]);
    assert.deepEqual(
      b.kinder.map((k) => k.name),
      [...GRUNDORDNER, "Archiv"],
    );
  });

  test("Zahlen werden nach oben summiert", () => {
    const b = baueBaum([
      { ordner: "Behörden & Steuern/Finanzamt", anzahl: 3 },
      { ordner: "Behörden & Steuern", anzahl: 1 },
    ]);
    const behoerden = b.kinder.find((k) => k.name === "Behörden & Steuern")!;
    assert.equal(behoerden.anzahl, 1);
    assert.equal(behoerden.gesamt, 4);
    assert.equal(behoerden.kinder[0].pfad, "Behörden & Steuern/Finanzamt");
    assert.equal(b.gesamt, 4);
  });

  test("Dokumente ganz oben zählen mit", () => {
    assert.equal(baueBaum([{ ordner: "", anzahl: 5 }]).gesamt, 5);
  });
});

describe("Suche", () => {
  test("leer bleibt leer, Steuerzeichen fallen weg, lang wird gekürzt", () => {
    assert.equal(suchbegriff("   "), "");
    assert.equal(suchbegriff("Grund\u0000steuer"), "Grund steuer");
    assert.equal(suchbegriff("x".repeat(500)).length, 200);
  });
});
