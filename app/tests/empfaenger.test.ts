import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  HINWEIS_OHNE_EMPFAENGER,
  HOECHSTENS_EMPFAENGER,
  leseEmpfaenger,
  ohneEmpfaengerHinweis,
} from "../lib/kontaktdaten";

/*
  Empfänger eines Entwurfs nachtragen (01.12.2026).

  Anlass: Ein Vorgang aus dem Fenster "Neuer Vorgang" ohne Mailadresse
  hatte einen Entwurf ohne Empfänger -- und die Akte keinen Weg, einen
  einzutragen. Senden ging bis zum Mailserver und kam mit dessen
  englischer Fehlermeldung zurück.
*/

describe("leseEmpfaenger", () => {
  test("eine Adresse, klein geschrieben", () => {
    assert.deepEqual(leseEmpfaenger("Anna.Beispiel@Example.org"), {
      ok: true,
      adressen: ["anna.beispiel@example.org"],
    });
  });

  test("mehrere, getrennt mit Komma, Semikolon oder Leerzeichen; doppelte fallen weg", () => {
    assert.deepEqual(leseEmpfaenger("a@example.org, b@example.org; c@example.org d@example.org a@example.org"), {
      ok: true,
      adressen: ["a@example.org", "b@example.org", "c@example.org", "d@example.org"],
    });
  });

  test("aus einer Mail kopiert: 'Name <adresse>', auch mit Komma im Namen", () => {
    assert.deepEqual(leseEmpfaenger("Becker, Jonas <J.Becker@example.org>; Anna <a@example.org>"), {
      ok: true,
      adressen: ["j.becker@example.org", "a@example.org"],
    });
  });

  test("ein Tippfehler verwirft die ganze Eingabe", () => {
    // Lieber nachfragen, als still an zwei von drei Empfängern senden.
    const r = leseEmpfaenger("a@example.org, anna.example.org");
    assert.equal(r.ok, false);
    assert.match(r.ok ? "" : r.fehler, /anna\.example\.org/);
    assert.equal(leseEmpfaenger("a@example.org, Becker, Jonas <j@example.org>, kaputt").ok, false);
  });

  test("leer", () => {
    for (const leer of ["", "   ", [], null, undefined, "<>", 42]) {
      const r = leseEmpfaenger(leer);
      assert.equal(r.ok, false, JSON.stringify(leer));
    }
  });

  test("eine Liste als Feld geht auch", () => {
    assert.deepEqual(leseEmpfaenger(["x@example.org", "y@example.org"]), {
      ok: true,
      adressen: ["x@example.org", "y@example.org"],
    });
  });

  test("höchstens zehn", () => {
    const viele = Array.from({ length: HOECHSTENS_EMPFAENGER + 1 }, (_, i) => `p${i}@example.org`);
    assert.equal(leseEmpfaenger(viele).ok, false);
    assert.equal(leseEmpfaenger(viele.slice(0, HOECHSTENS_EMPFAENGER)).ok, true);
  });
});

describe("Empfänger: Schnittstelle, Versand und Karte", () => {
  const route = readFileSync(new URL("../app/api/entwurf/[id]/route.ts", import.meta.url), "utf8");
  const versand = readFileSync(new URL("../lib/versand.ts", import.meta.url), "utf8");
  const karte = readFileSync(new URL("../components/EntwurfKarte.tsx", import.meta.url), "utf8");

  test("PATCH nimmt an_emails an, prüft und protokolliert", () => {
    assert.match(route, /body\.an_emails !== undefined/);
    assert.match(route, /leseEmpfaenger\(roh\)/);
    assert.match(route, /'entwurf_empfaenger_geaendert'/);
    // Nur solange es ein Entwurf ist -- ein gesendeter bleibt, wie er war.
    assert.match(route, /n\.status = 'entwurf'/);
  });

  test("Empfänger eintragen macht den Text nicht zu einem von Hand verfassten", () => {
    const teil = route.slice(route.indexOf("async function setzeEmpfaenger"));
    assert.doesNotMatch(teil, /verfasst_von/);
  });

  test("nur die Verwaltung darf Empfänger eintragen", () => {
    const teil = route.slice(route.indexOf("async function setzeEmpfaenger"));
    assert.match(teil, /sitzung\.rolle !== "verwalter"/);
  });

  test("der Kontakt bekommt die Adresse nur, wenn er noch keine hat", () => {
    assert.match(route, /WHERE NOT EXISTS \(SELECT 1 FROM kontakt_email WHERE kontakt_id = \$1\)/);
  });

  test("ohne Empfänger versucht der Versand nichts", () => {
    const sende = versand.slice(versand.indexOf("export async function sendeEntwurf"));
    const pruefung = sende.indexOf("Kein Empfänger eingetragen");
    assert.ok(pruefung > 0, "die Prüfung fehlt");
    assert.ok(pruefung < sende.indexOf("entscheideVersandweg("), "die Prüfung kommt zu spät");
  });

  test("die Karte sperrt Senden ohne Empfänger und zeigt das Feld im Kopf", () => {
    assert.match(karte, /<EmpfaengerFeld/);
    assert.match(karte, /disabled=\{busy \|\| laeuft \|\| ohneEmpfaenger\}/);
  });

  test("mit dem Empfänger verschwindet der Hinweis „Keine E-Mail-Adresse angegeben“", () => {
    const teil = route.slice(route.indexOf("async function setzeEmpfaenger"));
    assert.match(teil, /agent_notiz = \$3/);
    assert.match(teil, /ohneEmpfaengerHinweis\(zeile\.agent_notiz\)/);
  });

  test("der Hinweis beim Anlegen kommt aus derselben Konstante", () => {
    const vorschlag = readFileSync(new URL("../lib/vorgangsvorschlag.ts", import.meta.url), "utf8");
    assert.match(vorschlag, /HINWEIS_OHNE_EMPFAENGER/);
    assert.doesNotMatch(vorschlag, /Keine E-Mail-Adresse angegeben/);
  });
});

describe("ohneEmpfaengerHinweis", () => {
  test("nur der Hinweis: die Notiz wird leer", () => {
    assert.equal(ohneEmpfaengerHinweis(HINWEIS_OHNE_EMPFAENGER), null);
  });

  test("mit KI-Vermerk davor: der Vermerk bleibt", () => {
    assert.equal(
      ohneEmpfaengerHinweis(`Mit KI vorgeschrieben beim Anlegen des Vorgangs. ${HINWEIS_OHNE_EMPFAENGER}`),
      "Mit KI vorgeschrieben beim Anlegen des Vorgangs.",
    );
  });

  test("andere Notizen bleiben unberührt, auch mit Zeilenumbruch", () => {
    assert.equal(ohneEmpfaengerHinweis("Bitte Termin bestätigen.\nRückruf erbeten."), "Bitte Termin bestätigen.\nRückruf erbeten.");
    assert.equal(ohneEmpfaengerHinweis(null), null);
  });
});
