import { test, describe } from "node:test";
import assert from "node:assert/strict";
import {
  initialen,
  signaturBeginn,
  verdichte,
  vorschau,
  zerlegeMail,
  zitatBeginn,
} from "../lib/mailtext";

/*
  Die Beispiele sind erfunden, haben aber den Aufbau der Mails, die am
  01.12.2026 in der Akte "Angebot" standen: Outlook mit
  "-----Ursprüngliche Nachricht-----", Apple Mail mit "Am … schrieb …:"
  und ">"-Zeilen, zwölfzeilige Signaturen und HTML-Umwandlungen mit einer
  Leerzeile zwischen jeder Zeile.
*/

const OUTLOOK = `Guten Tag Herr Hofmann,

leider schaffen wir das Provisorium erst am Montag.



Mit freundlichen Grüßen
Jonas Becker

Glas & Rahmen Becker GmbH
Industriestraße 4
35390 Gießen

Tel: +49 641 000 0000
www.glas-rahmen-becker.de


-----Ursprüngliche Nachricht-----
Von: STIG Immobilien <verwaltung@stig-immobilien.de>
Gesendet: Donnerstag, 5. November 2026 15:30
An: Jonas Becker <j.becker@glas-rahmen-becker.de>
Betreff: AW: Angebot

Guten Tag Herr Becker,

am Sonntag ist ein Fenster zu Bruch gegangen.

Beste Grüße
Stephan Hofmann`;

const APPLE = `Guten Tag Herr Becker,

vielen Dank, Montag 8 Uhr passt.

Beste Grüße
Stephan Hofmann
STIG Immobilien eGbR

Am 12.11.2026 um 12:39 schrieb Jonas Becker <j.becker@glas-rahmen-becker.de>:

> Guten Tag Herr Hofmann,
>
> leider schaffen wir das Provisorium erst am Montag.`;

describe("zerlegeMail: das Zitat", () => {
  test("Outlook: ab der Zeile 'Ursprüngliche Nachricht' ist alles Zitat", () => {
    const t = zerlegeMail(OUTLOOK);
    assert.ok(t.zitat?.startsWith("-----Ursprüngliche Nachricht-----"));
    assert.ok(t.zitat?.includes("am Sonntag ist ein Fenster zu Bruch gegangen."));
    assert.ok(!t.text.includes("Ursprüngliche Nachricht"));
    assert.ok(t.text.includes("leider schaffen wir das Provisorium erst am Montag."));
  });

  test("Apple Mail: ab 'Am … schrieb …:' ist alles Zitat", () => {
    const t = zerlegeMail(APPLE);
    assert.ok(t.zitat?.startsWith("Am 12.11.2026 um 12:39 schrieb Jonas Becker"));
    assert.ok(t.zitat?.includes("> leider schaffen wir"));
    assert.equal(
      t.text,
      "Guten Tag Herr Becker,\n\nvielen Dank, Montag 8 Uhr passt.\n\nBeste Grüße\nStephan Hofmann\nSTIG Immobilien eGbR",
    );
  });

  test("die Kopfzeile darf über zwei Zeilen umbrochen sein", () => {
    const t = zerlegeMail(
      "Passt so.\n\nAm 12.11.2026 um 12:39 schrieb Jonas Becker\n<j.becker@glas-rahmen-becker.de>:\n\n> alt",
    );
    assert.equal(t.text, "Passt so.");
    assert.ok(t.zitat?.startsWith("Am 12.11.2026"));
  });

  test("Gmail mit Wochentag und 'Uhr'", () => {
    const t = zerlegeMail(
      "Danke!\n\nAm Do., 12. Nov. 2026 um 12:39 Uhr schrieb Jonas Becker <j@b.de>:\n> alt",
    );
    assert.equal(t.text, "Danke!");
    assert.ok(t.zitat);
  });

  test("englisch: 'On … wrote:'", () => {
    const t = zerlegeMail(
      "Thanks, see you Monday.\n\nOn Thu, Nov 12, 2026 at 12:39 PM Jonas Becker <j@b.de> wrote:\n> old",
    );
    assert.equal(t.text, "Thanks, see you Monday.");
    assert.ok(t.zitat?.startsWith("On Thu"));
  });

  test("Outlook ohne Trennlinie: 'Von:' und kurz darauf 'Gesendet:'", () => {
    const t = zerlegeMail(
      "Erledigt.\n\nVon: Anna Beispiel <anna@example.org>\nGesendet: Montag, 2. November 2026 08:00\nAn: verwaltung@stig-immobilien.de\nBetreff: Heizung\n\nDie Heizung ist kalt.",
    );
    assert.equal(t.text, "Erledigt.");
    assert.ok(t.zitat?.startsWith("Von: Anna Beispiel"));
  });

  test("Outlook mit Unterstrichlinie", () => {
    const t = zerlegeMail(
      "Anbei.\n\n________________________________\nVon: Anna <a@b.de>\nGesendet: heute\n\nalt",
    );
    assert.equal(t.text, "Anbei.");
    assert.ok(t.zitat?.startsWith("________________________________"));
  });

  test("ein Satz mit 'schrieb' ist keine Kopfzeile", () => {
    // Ohne Datum und Uhrzeit ist das die Mitteilung selbst.
    const roh =
      "Guten Tag,\n\nAm Dienstag um 10:00 schrieb mir der Mieter:\nDie Heizung ist kalt.\n\nGruß\nAnna";
    const t = zerlegeMail(roh);
    assert.equal(t.zitat, null);
    assert.ok(t.text.includes("Die Heizung ist kalt."));
    assert.equal(
      zerlegeMail("Am Montag schrieb ich Ihnen bereits:\nBitte zahlen.").zitat,
      null,
    );
  });

  test("Antworten zwischen zitierten Zeilen bleiben sichtbar", () => {
    // Wer zwischen die >-Zeilen antwortet, hätte seine Antwort sonst im
    // eingeklappten Teil.
    const roh = "> Wann kommen Sie?\nMontag um 8.\n> Brauchen Sie einen Schlüssel?\nJa, bitte.";
    const t = zerlegeMail(roh);
    assert.equal(t.zitat, null);
    assert.ok(t.text.includes("Ja, bitte."));
  });

  test("ein >-Block am Ende ist Zitat, samt 'X schrieb:' davor", () => {
    const t = zerlegeMail("Ja, passt.\n\nJonas Becker schrieb:\n> Montag?\n> Gruß");
    assert.equal(t.text, "Ja, passt.");
    assert.equal(t.zitat, "Jonas Becker schrieb:\n> Montag?\n> Gruß");
  });

  test("steht vor dem Zitat nichts, wird nicht zerlegt", () => {
    // Eine reine Weiterleitung soll nicht leer aussehen.
    const roh = "-----Ursprüngliche Nachricht-----\nVon: Anna <a@b.de>\nGesendet: heute\n\nDie Heizung ist kalt.";
    const t = zerlegeMail(roh);
    assert.equal(t.zitat, null);
    assert.ok(t.text.includes("Die Heizung ist kalt."));
  });
});

describe("zerlegeMail: die Signatur", () => {
  test("Gruß und Name bleiben stehen, Anschrift und Telefon klappen ein", () => {
    const t = zerlegeMail(OUTLOOK);
    assert.ok(t.text.endsWith("Mit freundlichen Grüßen\nJonas Becker"));
    assert.equal(
      t.signatur,
      "Glas & Rahmen Becker GmbH\nIndustriestraße 4\n35390 Gießen\n\nTel: +49 641 000 0000\nwww.glas-rahmen-becker.de",
    );
  });

  test("eine kurze Unterschrift bleibt ganz stehen", () => {
    // "Stephan Hofmann / STIG Immobilien eGbR" -- eine Zeile nach dem
    // Namen lohnt das Einklappen nicht.
    const t = zerlegeMail(APPLE);
    assert.equal(t.signatur, null);
  });

  test("'i. A.' zwischen Gruß und Name", () => {
    const roh =
      "Bitte senden Sie die Belege.\n\nMit freundlichen Grüßen\n\nIm Auftrag\n\nPetra Muster\n\n\n\nStadt Gießen\n\nBerliner Platz 1\n\n35390 Gießen";
    const t = zerlegeMail(roh);
    assert.ok(t.text.endsWith("Im Auftrag\n\nPetra Muster"), t.text);
    assert.equal(t.signatur, "Stadt Gießen\n\nBerliner Platz 1\n\n35390 Gießen");
  });

  test("ein PS unter der Signatur verhindert das Einklappen", () => {
    const roh = "Text.\n\nViele Grüße\nAnna\nMusterweg 1\n12345 Ort\nTel 0123\nPS: Der Keller ist auch nass.";
    assert.equal(zerlegeMail(roh).signatur, null);
  });

  test("der Trenner '-- ' leitet eine Signatur ein", () => {
    const t = zerlegeMail("Kurz und gut.\n-- \nAnna Beispiel\nTel 0123");
    assert.equal(t.text, "Kurz und gut.");
    assert.equal(t.signatur, "Anna Beispiel\nTel 0123");
  });

  test("'Gruß' am Zeilenende wird erkannt (ß ist für \\b kein Buchstabe)", () => {
    const zeilen = ["Ok.", "", "Gruß", "Anna", "Weg 1", "12345 Ort", "Tel 0123"];
    assert.equal(signaturBeginn(zeilen), 4);
  });

  test("'Von meinem iPhone gesendet' wandert in die Signatur", () => {
    const t = zerlegeMail("Passt.\n\nVon meinem iPhone gesendet");
    assert.equal(t.text, "Passt.");
    assert.equal(t.signatur, "Von meinem iPhone gesendet");
  });
});

describe("zerlegeMail: Leerzeilen und Anhänge", () => {
  test("viele Leerzeilen werden eine", () => {
    const roh = "Sehr geehrter Herr Hofmann,\n\n\n\nanbei die Rechnung.\n\n\n\n\nMit freundlichen Grüßen\n\n\n";
    assert.equal(
      zerlegeMail(roh).text,
      "Sehr geehrter Herr Hofmann,\n\nanbei die Rechnung.\n\nMit freundlichen Grüßen",
    );
  });

  test("Windows-Zeilenenden und geschützte Leerzeichen", () => {
    assert.equal(zerlegeMail("a\r\n\r\n\r\nb  ").text, "a\n\nb");
  });

  test("die Zeile [Anhänge: …] wird zur Liste", () => {
    const t = zerlegeMail("Anbei.\n\n[Anhänge: Angebot.pdf, Datenblatt.pdf]");
    assert.equal(t.text, "Anbei.");
    assert.deepEqual(t.anhaenge, ["Angebot.pdf", "Datenblatt.pdf"]);
  });

  test("verdichte entfernt Leerzeilen vorne und hinten", () => {
    assert.equal(verdichte(["", "", "a", "", "", "b", "", ""]), "a\n\nb");
  });

  test("leere und fehlende Texte", () => {
    assert.deepEqual(zerlegeMail(""), { text: "", signatur: null, zitat: null, anhaenge: [] });
    assert.deepEqual(zerlegeMail(null), { text: "", signatur: null, zitat: null, anhaenge: [] });
  });

  test("zitatBeginn findet nichts in einer Mail ohne Zitat", () => {
    assert.equal(zitatBeginn(["Hallo", "", "Die Heizung ist kalt."]), -1);
  });

  test("nichts geht verloren: Text, Signatur und Zitat zusammen enthalten jede Zeile", () => {
    const t = zerlegeMail(OUTLOOK);
    const zusammen = [t.text, t.signatur, t.zitat].join("\n");
    for (const zeile of OUTLOOK.split("\n").map((z) => z.trim()).filter(Boolean)) {
      assert.ok(zusammen.includes(zeile), `verloren: ${zeile}`);
    }
  });
});

describe("vorschau", () => {
  test("ohne Anrede, ohne Zitat, in einer Zeile", () => {
    assert.equal(
      vorschau(APPLE),
      "vielen Dank, Montag 8 Uhr passt. Beste Grüße Stephan Hofmann STIG Immobilien eGbR",
    );
  });

  test("schneidet an einer Wortgrenze", () => {
    const v = vorschau("Hallo,\n\n" + "Wort ".repeat(60), 40);
    assert.ok(v.length <= 42, v);
    assert.ok(v.endsWith(" …"));
  });

  test("eine Mail, die nur aus der Anrede besteht, behält sie", () => {
    assert.equal(vorschau("Hallo Stephan,"), "Hallo Stephan,");
  });
});

describe("initialen", () => {
  test("Vor- und Nachname", () => {
    assert.equal(initialen("Jonas Becker"), "JB");
    assert.equal(initialen("Dr. Anna Maria Beispiel"), "AB");
  });

  test("Firmen ohne Rechtsform und Bindewörter", () => {
    assert.equal(initialen("Glas & Rahmen Becker GmbH"), "GB");
    assert.equal(initialen("STIG Immobilien"), "SI");
    assert.equal(initialen("Sanitär Pro"), "SP");
  });

  test("Mailadressen: bei info@ zählt die Domain", () => {
    assert.equal(initialen("info@elektro-fatschi.de"), "EF");
    assert.equal(initialen("stephan.hofmann@me.com"), "SH");
  });

  test("leer", () => {
    assert.equal(initialen(""), "?");
    assert.equal(initialen(null), "?");
  });
});
