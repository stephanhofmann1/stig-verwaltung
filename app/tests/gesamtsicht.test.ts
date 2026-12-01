import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ohneKommentare } from "./quelltext";

/**
 * Gesamtsicht (db/042) und Objektumzug (db/043, umzug.sh).
 *
 * Beides arbeitet an der Grenze zwischen zwei Bereichen. Die Tests halten
 * fest, was nie passieren darf:
 *  - dass die Gesamtsicht etwas anderes als LESEN erlaubt,
 *  - dass sie Bereiche zeigt, die nicht aus der Datenbank kommen,
 *  - dass ein Umzug ohne Sicherung oder ohne Nachprüfung läuft.
 *
 * Der Umzug selbst ist am 02.12.2026 auf einer Kopie der Datenbank in
 * beide Richtungen gelaufen (hin, zurück, wieder hin), samt Einspielen
 * der Sicherung. Das hier sind die Zusagen, die das absichern.
 */

const lies = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const sql042 = lies("../../db/042_gesamtsicht.sql");
const sql043 = lies("../../db/043_objekt_umzug.sql");
const db = ohneKommentare(lies("../lib/db.ts"));
const route = ohneKommentare(lies("../app/api/mandant/gesamtsicht/route.ts"));
const wechseln = ohneKommentare(lies("../app/api/mandant/wechseln/route.ts"));
const wahl = lies("../components/MandantWahl.tsx");
const proxy = ohneKommentare(lies("../proxy.ts"));
const skript = lies("../../umzug.sh");
const ablauf = lies("../../.github/workflows/umzug.yml");
const einspielen = lies("../../.github/workflows/einspielen.yml");

describe("Gesamtsicht: nur lesen", () => {
  test("die zusätzlichen Policies gelten nur für SELECT", () => {
    assert.match(sql042, /FOR SELECT USING \(mandant_id = ANY \(lese_mandanten\(\)\)\)/);
    const ohne = sql042.replace(/--[^\n]*/g, "");
    assert.doesNotMatch(ohne, /FOR (ALL|INSERT|UPDATE|DELETE)/);
  });

  test("Zugangs- und Geheimnistabellen bleiben außen vor", () => {
    for (const t of ["benutzer", "benutzer_zugang", "mieter_zugang", "fints_zugang", "mandant"]) {
      assert.match(sql042, new RegExp(`'${t}'`), t);
    }
  });

  test("ohne gesetzte Liste sieht niemand mehr als vorher", () => {
    // Leeres app.mandanten -> leeres Array -> die Policy trifft nichts.
    assert.match(sql042, /coalesce\([^;]*'\{\}'::uuid\[\]\)/);
  });

  test("die Anwendung kann keine Policies nachziehen", () => {
    assert.match(sql042, /REVOKE ALL ON FUNCTION richte_gesamtsicht_ein\(\) FROM PUBLIC/);
  });

  test("in der Gesamtsicht läuft jede Transaktion READ ONLY", () => {
    assert.match(db, /gesamt \? "BEGIN READ ONLY" : "BEGIN"/);
    // app.mandanten wird nur zusammen mit READ ONLY gesetzt.
    assert.match(db, /if \(gesamt\) \{\s*await c\.query\(`SELECT set_config\('app\.mandanten'/);
  });

  test("die Bereiche kommen aus der Datenbank, nicht aus dem Keks", () => {
    assert.match(db, /zugaengeFuer\(sitzung\)/);
    assert.match(db, /get\(KEKS_GESAMT\)\?\.value !== "1"/);
  });

  test("nächtliche Läufe mit festem Bereich bleiben in genau einem", () => {
    assert.match(db, /if \(gesetzterMandant\(\)\) return null;/);
  });

  test("Mieter bekommen nie eine Gesamtsicht", () => {
    assert.match(db, /sitzung\.rolle === "mieter"\) return null/);
    assert.match(route, /sitzung\.rolle === "mieter"/);
  });

  test("Schreibversuch gibt einen verständlichen Satz statt 500er-Text", () => {
    assert.match(db, /code === "25006"/);
    assert.match(db, /throw uebersetze\(e\)/);
  });

  test("der Keks ist httpOnly und nur bei mehreren Bereichen zu haben", () => {
    assert.match(route, /httpOnly: true/);
    assert.match(route, /\.length < 2/);
  });

  test("wer einen Bereich wählt, verlässt die Gesamtsicht", () => {
    const loeschungen = wechseln.match(/cookies\.delete\(KEKS_GESAMT\)/g) ?? [];
    assert.ok(loeschungen.length >= 2, "beim Wechsel und beim Zurück in denselben Bereich");
  });

  test("der Proxy weist Schreibversuche vorher mit 409 ab", () => {
    assert.match(proxy, /get\(KEKS_GESAMT\)\?\.value === "1" &&\s*SCHREIBEND\.has\(req\.method\)/);
    assert.match(proxy, /fehler: NUR_LESEN \}, \{ status: 409 \}/);
  });

  test("offen bleibt nur der Weg hinaus, nicht der ganze Mandantenpfad", () => {
    assert.match(proxy, /pfad !== "\/api\/mandant\/wechseln"/);
    assert.match(proxy, /pfad !== "\/api\/mandant\/gesamtsicht"/);
    assert.doesNotMatch(proxy, /startsWith\("\/api\/mandant\/"\)/);
  });

  test("die Auswahl heißt so, dass klar ist: nur lesen", () => {
    assert.match(wahl, /Alle Bereiche \(nur lesen\)/);
  });
});

describe("Objektumzug: Datenbankfunktion", () => {
  test("nur der Superuser darf umziehen", () => {
    for (const f of ["objekt_umzug\\(uuid, uuid, boolean\\)", "umzug_verweise\\(\\)", "umzug_loesbar\\(text, text\\)"]) {
      assert.match(sql043, new RegExp(`REVOKE ALL ON FUNCTION ${f} FROM PUBLIC`), f);
    }
  });

  test("Vorgabe ist der Probelauf", () => {
    assert.match(sql043, /p_ausfuehren boolean DEFAULT false/);
  });

  test("die Fremdschlüsselprüfung wird nach dem Umzug wieder eingeschaltet", () => {
    assert.match(sql043, /session_replication_role = replica/);
    assert.match(sql043, /session_replication_role = origin/);
  });

  test("am Ende wird jeder Verweis nachgeprüft, sonst Abbruch", () => {
    assert.match(sql043, /Umgezogen und nachgeprüft/);
    assert.match(sql043, /RAISE EXCEPTION/);
  });

  test("ein geteilter Kontakt wird kopiert, nicht weggenommen", () => {
    assert.match(sql043, /KOPIERT/);
  });
});

describe("Objektumzug: Skript und Ablauf", () => {
  test("erst die Sicherung, dann der Umzug", () => {
    const sicherung = skript.indexOf("pg_dump");
    const umzug = skript.indexOf("FROM objekt_umzug(");
    assert.ok(sicherung > 0 && umzug > sicherung);
  });

  test("alle Compose-Werte werden gesetzt, nicht nur das DB-Passwort", () => {
    // Sonst bricht docker compose ab, bevor irgendetwas läuft.
    assert.match(skript, /grep -oE '\\\$\\\{\[A-Z_\]\[A-Z0-9_\]\*' compose\.yaml/);
  });

  test("eine leere Sicherung bricht ab", () => {
    assert.match(skript, /Sicherung ist leer -- Abbruch/);
  });

  test("der Probelauf rollt alles zurück, auch den neuen Bereich", () => {
    assert.match(skript, /ENDE="ROLLBACK"/);
    assert.match(skript, /MODUS="\$\{MODUS:-probe\}"/);
  });

  test("ohne berechtigten Benutzer kein Umzug", () => {
    assert.match(skript, /niemand würde den neuen Bereich sehen/);
  });

  test("der Ablauf startet nur von Hand und mit Probe als Vorgabe", () => {
    assert.match(ablauf, /on:\s*\n\s*workflow_dispatch:/);
    assert.doesNotMatch(ablauf, /\n\s*(push|pull_request|schedule):/);
    assert.match(ablauf, /default: probe/);
  });

  test("derselbe festgeschriebene Server-Schlüssel wie beim Einspielen", () => {
    const fp = (s: string) => s.match(/ERWARTET: "(SHA256:[^"]+)"/)?.[1];
    assert.ok(fp(ablauf));
    assert.equal(fp(ablauf), fp(einspielen));
  });

  test("Eingaben werden nie in den Befehl hineingeschrieben", () => {
    // ${{ inputs.x }} direkt in run: wäre Befehlseinschleusung.
    // Nur die eingerückten Zeilen direkt unter jedem "run: |".
    const runs = [...ablauf.matchAll(/\n( *)run: \|\n((?:\1  [^\n]*\n|\s*\n)*)/g)]
      .map((m) => m[2])
      .join("\n");
    assert.match(runs, /bash umzug\.sh/);
    assert.doesNotMatch(runs, /\$\{\{\s*inputs\./);
  });
});
