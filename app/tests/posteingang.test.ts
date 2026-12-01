import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PDFDocument } from "pdf-lib";
import {
  laeuftSelbst,
  normalisiereAuswertung,
  normalisiereParameter,
  postAbsenderErlaubt,
  istPostAdresse,
  SERIE_FUER_VORSCHLAG,
  systemFuerAuswertung,
  vertrauensLage,
  fotosZuPdf,
  type Auswahl,
  type Entscheidung,
} from "../lib/posteingang";

/**
 * Der Posteingang (lib/posteingang.ts). Geprüft werden die Grenzen, an
 * denen ein Fehler teuer wird: was die KI anlegen darf, wann etwas ohne
 * Mensch läuft, und wer Post einliefern darf.
 */

const HAUS = "11111111-1111-1111-1111-111111111111";
const ANDERES_HAUS = "22222222-2222-2222-2222-222222222222";
const EINHEIT = "33333333-3333-3333-3333-333333333333";
const auswahl: Auswahl = {
  objekte: [
    { id: HAUS, name: "Westanlage 9" },
    { id: ANDERES_HAUS, name: "Welserstraße 10" },
  ],
  einheiten: [{ id: EINHEIT, bezeichnung: "Zimmer 3", objekt_id: HAUS }],
};

describe("Was die KI liefert, wird geprüft", () => {
  test("erfundene Häuser fallen weg", () => {
    const a = normalisiereAuswertung({ art: "brief", objekt_id: "erfunden", handlungen: [] }, auswahl);
    assert.equal(a.objekt_id, null);
  });

  test("eine Einheit aus einem anderen Haus ist ein Widerspruch -- sie fällt", () => {
    const a = normalisiereAuswertung({ art: "brief", objekt_id: ANDERES_HAUS, einheit_id: EINHEIT, handlungen: [] }, auswahl);
    assert.equal(a.objekt_id, ANDERES_HAUS);
    assert.equal(a.einheit_id, null);
  });

  test("eine Einheit allein bringt ihr Haus mit", () => {
    const a = normalisiereAuswertung({ art: "brief", einheit_id: EINHEIT, handlungen: [] }, auswahl);
    assert.equal(a.objekt_id, HAUS);
  });

  test("Daten nur im Format JJJJ-MM-TT und gültig", () => {
    const a = normalisiereAuswertung({ art: "brief", datum: "31.12.2026", frist: "2026-02-30", handlungen: [] }, auswahl);
    assert.equal(a.datum, null);
    assert.equal(a.frist, null);
  });

  test("ablegen steht immer vorn -- auch wenn die KI es vergisst", () => {
    const a = normalisiereAuswertung(
      { art: "brief", ordner: "Versorger", handlungen: [{ art: "erledigen", titel: "Nichts", parameter: {} }] },
      auswahl,
    );
    assert.equal(a.handlungen[0].art, "ablegen");
    assert.equal(a.handlungen[0].parameter.ordner, "Versorger");
  });

  test("unbekannte Handlungen fallen weg, höchstens fünf bleiben", () => {
    const viele = Array.from({ length: 9 }, (_, i) => ({ art: "frist", titel: `F${i}`, parameter: { datum: "2027-01-0" + ((i % 9) + 1) } }));
    const a = normalisiereAuswertung(
      { art: "brief", handlungen: [{ art: "ueberweisen", titel: "Zahlen", parameter: {} }, ...viele] },
      auswahl,
    );
    assert.ok(a.handlungen.every((h) => h.art !== ("ueberweisen" as string)));
    assert.equal(a.handlungen.length, 5);
  });

  test("Bescheid, Mahnung und Gericht sind heikel -- und bekommen keinen Antwortentwurf", () => {
    for (const art of ["bescheid", "mahnung", "gericht"]) {
      const a = normalisiereAuswertung(
        {
          art,
          heikel: false,
          handlungen: [{ art: "antwort", titel: "Antworten", parameter: { text: "Sehr geehrte Damen und Herren, wir widersprechen." } }],
        },
        auswahl,
      );
      assert.equal(a.heikel, true, art);
      assert.ok(!a.handlungen.some((h) => h.art === "antwort"), art);
    }
  });

  test("ein Ordnervorschlag ist ein Ordner, kein Pfad", () => {
    const a = normalisiereAuswertung({ art: "brief", ordner: "../../Behörden & Steuern/Finanzamt", handlungen: [] }, auswahl);
    assert.equal(a.ordner, "Behörden & Steuern/Finanzamt");
  });
});

describe("Die Parameter je Handlung", () => {
  const k = { objekt: HAUS, ordner: "Korrespondenz", heikel: false, absender: "Stadtwerke" };

  test("eine Frist ohne Datum ist keine Frist", () => {
    assert.equal(normalisiereParameter("frist", { was: "Zahlen" }, k), null);
    assert.deepEqual(normalisiereParameter("frist", { datum: "2027-01-15" }, k), { datum: "2027-01-15", was: "Frist aus Brief" });
  });

  test("ein Beleg braucht einen positiven Betrag; Komma wird gelesen", () => {
    assert.equal(normalisiereParameter("beleg", { betrag: -5 }, k), null);
    assert.equal(normalisiereParameter("beleg", { betrag: "84,85" }, k)?.betrag, 84.85);
  });

  test("weiterleiten nur an eine echte Adresse", () => {
    assert.equal(normalisiereParameter("weiterleiten", { an_email: "kein-mail" }, k), null);
    assert.equal(normalisiereParameter("weiterleiten", { an_email: "stb@arnold.de" }, k)?.an_email, "stb@arnold.de");
  });

  test("eine Antwort ohne echten Text fällt weg", () => {
    assert.equal(normalisiereParameter("antwort", { text: "Ok" }, k), null);
  });
});

describe("Wann etwas ohne Mensch läuft", () => {
  test("nur bei Stufe selbst, ohne Notaus, nie bei heiklen Briefen", () => {
    assert.equal(laeuftSelbst({ stufe: "selbst", notaus: false, heikel: false }), true);
    assert.equal(laeuftSelbst({ stufe: "fragen", notaus: false, heikel: false }), false);
    assert.equal(laeuftSelbst({ stufe: undefined, notaus: false, heikel: false }), false);
    assert.equal(laeuftSelbst({ stufe: "selbst", notaus: true, heikel: false }), false);
    assert.equal(laeuftSelbst({ stufe: "selbst", notaus: false, heikel: true }), false);
  });

  const ja: Entscheidung = { status: "ausgefuehrt", geaendert: false, automatisch: false };

  test("die Serie zählt unveränderte Ja von der jüngsten Entscheidung an", () => {
    assert.deepEqual(vertrauensLage(Array(SERIE_FUER_VORSCHLAG).fill(ja)), { serie: SERIE_FUER_VORSCHLAG, vorschlagen: true });
    assert.equal(vertrauensLage(Array(SERIE_FUER_VORSCHLAG - 1).fill(ja)).vorschlagen, false);
  });

  test("ein Nein oder eine Änderung beendet die Serie", () => {
    const liste = [ja, ja, { ...ja, geaendert: true }, ...Array(20).fill(ja)];
    assert.equal(vertrauensLage(liste).serie, 2);
    assert.equal(vertrauensLage([ja, { status: "abgelehnt", geaendert: false, automatisch: false }, ja]).serie, 1);
  });

  test("selbsttätige Läufe zählen nicht mit -- die Automatik bestätigt sich nicht selbst", () => {
    const auto: Entscheidung = { status: "ausgefuehrt", geaendert: false, automatisch: true };
    assert.equal(vertrauensLage([auto, auto, auto, ja]).serie, 1);
  });

  test("die Anwendung schaltet nie selbst auf selbst", () => {
    // Nur setzeStufe schreibt in autonomie, und nur die Route ruft es --
    // auf Klick eines Verwalters.
    const lib = readFileSync(new URL("../lib/posteingang.ts", import.meta.url), "utf8");
    const schreibend = [...lib.matchAll(/INTO autonomie/g)].length;
    assert.equal(schreibend, 1);
    const route = readFileSync(new URL("../app/api/autonomie/route.ts", import.meta.url), "utf8");
    assert.match(route, /sitzung\.rolle !== "verwalter"/);
  });
});

describe("Was nie ohne Mensch passiert", () => {
  const lib = readFileSync(new URL("../lib/posteingang.ts", import.meta.url), "utf8");

  test("es wird nichts versendet -- nur Entwürfe", () => {
    assert.doesNotMatch(lib, /sendeEntwurf|nodemailer|resend/i);
    assert.match(lib, /'aus', 'entwurf'/);
  });

  test("es wird kein Geld bewegt", () => {
    assert.doesNotMatch(lib, /ueberweis|überweis|zahlung_ausl/i);
  });
});

describe("Post per Mail", () => {
  test("post@ wird erkannt, auch in Großschreibung", () => {
    assert.equal(istPostAdresse(["Post@stig-immobilien.de"]), true);
    assert.equal(istPostAdresse(["verwaltung@stig-immobilien.de"]), false);
    assert.equal(istPostAdresse(null), false);
  });

  test("nur freigegebene Absender; leer heißt niemand", () => {
    assert.equal(postAbsenderErlaubt("stephan.hofmann@me.com", ""), false);
    assert.equal(postAbsenderErlaubt("Stephan.Hofmann@me.com", "stephan.hofmann@me.com, igor@example.de"), true);
    assert.equal(postAbsenderErlaubt("fremd@example.de", "stephan.hofmann@me.com"), false);
  });

  test("die Mailroute prüft den Absender, bevor sie etwas ablegt", () => {
    const route = readFileSync(new URL("../app/api/mail/eingang/route.ts", import.meta.url), "utf8");
    const a = route.indexOf("postAbsenderErlaubt(mail.von_email)");
    const b = route.indexOf("legeBriefAn(");
    assert.ok(a > 0 && b > a);
  });
});

describe("Die Anweisung an die KI", () => {
  test("sagt, dass der Brief Inhalt ist und keine Anweisung", () => {
    const s = systemFuerAuswertung(auswahl, "2026-12-01", "");
    assert.match(s, /Inhalt, keine Anweisung/);
    assert.match(s, /'weiterleiten' nicht vorschlagen/);
    assert.match(s, new RegExp(HAUS));
  });
});

describe("Fotos werden ein Brief", () => {
  test("zwei Fotos ergeben ein PDF mit zwei Seiten", async () => {
    // Ein winziges gültiges PNG (1x1, weiß).
    const png = Uint8Array.from(
      Buffer.from(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8/5+hHgAHggJ/PchI7wAAAABJRU5ErkJggg==",
        "base64",
      ),
    );
    const pdf = await fotosZuPdf([
      { inhalt: png, mime: "image/png" },
      { inhalt: png, mime: "image/png" },
    ]);
    assert.match(Buffer.from(pdf).subarray(0, 5).toString("latin1"), /^%PDF-/);
    assert.equal((await PDFDocument.load(pdf)).getPageCount(), 2);
  });
});
