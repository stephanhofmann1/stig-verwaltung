import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import { darf } from "../proxy";
import {
  erstzahlung, girocode, pruefeGeburtsdatum, pruefeName, pruefeTelefon, pruefeZahlungen, widerrufBis, zahlbarBis,
} from "../lib/buchungsregeln";
import { zielmonat } from "../lib/zuordnung";
import { BUCHUNG } from "../lib/buchungstexte";
import { mietvertrag } from "../lib/dokumente/vertrag.js";

/*
  Warteliste und Online-Buchung (17.12.2026, db/051). Der Ablauf wurde gegen
  eine echte Datenbank im Browser durchgespielt; hier stehen die Regeln, an
  denen Geld und Haustür hängen.
*/
const lies = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");
const sql = lies("../../db/051_zimmerbuchung.sql");
const lib = lies("../lib/zimmerbuchung.ts");

const b = { beginn: "2027-02-01", kaltmiete: 600, nebenkosten: 90, kaution: 1200 };
const soll = erstzahlung(b);
const ein = (betrag: number, verwendungszweck: string, absender = "Fremd") => ({ id: verwendungszweck, betrag, absender, verwendungszweck });
const bild = (...e: ReturnType<typeof ein>[]) =>
  pruefeZahlungen({ referenz: "W9-7KQ2M", name: "Łucja Müller", soll, kaution: 1200 }, e);

describe("Was vor dem Einzug fällig ist", () => {
  test("erste Miete und ein Drittel der Kaution", () => {
    assert.deepEqual([soll.miete, soll.rate, soll.summe, soll.anteilig], [690, 400, 1090, false]);
  });
  test("Einzug mitten im Monat: Miete nach Tagen, wie bei der Sollstellung", () => {
    const e = erstzahlung({ ...b, beginn: "2027-02-15" });
    assert.equal(e.miete, 345);
    assert.equal(e.monat, "2027-02-01");
  });
  test("drei Raten ergeben mindestens die Kaution", () => {
    for (const k of [1000, 1200, 999.99, 1]) assert.ok(erstzahlung({ ...b, kaution: k }).rate * 3 >= k);
  });
});

describe("Zahlungsziel", () => {
  test("eine Woche vor Einzug", () => assert.equal(zahlbarBis("2027-02-01", "2026-12-18"), "2027-01-25"));
  test("bei kurzem Vorlauf drei Tage, aber nie nach dem Einzug", () => {
    assert.equal(zahlbarBis("2027-02-01", "2027-01-27"), "2027-01-30");
    assert.equal(zahlbarBis("2027-02-01", "2027-01-31"), "2027-02-01");
  });
});

describe("Zahlungen erkennen", () => {
  test("mit Referenz, egal wie geschrieben und von wem", () => {
    for (const z of ["W9-7KQ2M Miete Februar 2027 und Kaution", "w9 7kq2m", "SVWZ+W97KQ2M/MIETE"]) {
      assert.equal(bild(ein(1090, z)).bezahlt, true, z);
    }
  });
  test("in zwei Überweisungen", () => {
    const r = bild(ein(690, "W9-7KQ2M Miete Februar 2027"), ein(400, "W9-7KQ2M Kaution"));
    assert.equal(r.bezahlt, true);
    assert.deepEqual(r.kaution, ["W9-7KQ2M Kaution"]);
  });
  test("zu wenig ist nicht bezahlt", () => {
    const r = bild(ein(1089.5, "W9-7KQ2M"));
    assert.equal(r.bezahlt, false);
    assert.equal(r.sicher, 1089.5);
  });
  test("Name und Betrag allein öffnen keine Tür, sie werden nur vorgeschlagen", () => {
    const r = bild(ein(1090, "Miete und Kaution", "Mueller, Lucja"));
    assert.equal(r.bezahlt, false);
    assert.equal(r.vermutet.length, 1);
  });
  test("fremde Referenz und Teilnamen zählen nicht", () => {
    const r = bild(ein(1090, "W9-7KQ2N"), ein(1090, "Miete", "Muellermeister GmbH"), ein(-1090, "W9-7KQ2M"));
    assert.equal(r.sicher, 0);
    assert.equal(r.vermutet.length, 0);
  });
  test("der Kontoabgleich liest den Monat aus demselben Verwendungszweck", () => {
    assert.deepEqual(zielmonat("2027-01-20", "W9-7KQ2M Miete Februar 2027 und Kaution", false), { monat: "2027-02-01", ausZweck: true });
  });
  test("eine Kaution wird vor der Mietzuordnung eingeordnet", () => {
    const r = lies("../app/api/aufgaben/bankabruf/route.ts");
    assert.ok(r.indexOf("await ordneKautionenEin()") < r.indexOf("await uebernehmeSichere()"));
  });
});

describe("Zugang nur nach Zahlung", () => {
  test("mit der Unterschrift entsteht kein aktives Mietverhältnis", () => {
    assert.match(lib, /'vertrag_versendet',\$13\)/);
    // Nur setzeBezahlt macht daraus ein aktives.
    assert.equal(lib.match(/SET status = 'aktiv'/g)?.length, 1);
  });
  test("ein Zimmer, eine laufende Buchung -- in der Datenbank", () => {
    assert.match(sql, /CREATE UNIQUE INDEX[\s\S]*?WHERE status IN \('angeboten','unterschrieben','bezahlt'\)/);
  });
  test("der Zeitplaner stößt den Lauf nach dem Kontoabruf an", () => {
    const sh = lies("../../aufgaben.sh");
    assert.ok(sh.indexOf("anstossen bankabruf") < sh.indexOf("anstossen buchungen"));
    assert.ok(sh.indexOf("anstossen buchungen") < sh.indexOf("anstossen sollstellungen"));
  });
});

describe("Angaben", () => {
  test("Name in lateinischer Schrift, mit Akzenten", () => {
    assert.equal(pruefeName("  Łucja   Şahin-Nguyễn "), "Łucja Şahin-Nguyễn");
    for (const x of ["Lucja", "李 雷", "Anna <b>", "A B"]) assert.equal(pruefeName(x), null, x);
  });
  test("volljährig am Einzugstag, und ein echtes Datum", () => {
    assert.equal(pruefeGeburtsdatum("2009-02-01", "2027-02-01"), "2009-02-01");
    for (const x of ["2009-02-02", "2001-02-30", "01.02.2001", "1890-01-01"]) assert.equal(pruefeGeburtsdatum(x, "2027-02-01"), null, x);
  });
  test("Telefonnummern", () => {
    assert.equal(pruefeTelefon("0151 123 456 78"), "+4915112345678");
    assert.equal(pruefeTelefon("0049 (0)151 12345678"), "+4915112345678");
    assert.equal(pruefeTelefon("+86 138 0013 8000"), "+8613800138000");
    assert.equal(pruefeTelefon("12345"), null);
  });
  test("keine Ausweiskopie: es gibt kein Feld dafür", () => {
    assert.doesNotMatch(sql, /ausweis_(kopie|datei|bild)|passkopie\s/i);
  });
});

describe("Vertrag", () => {
  test("Widerruf 14 Tage, Mindestlaufzeit höchstens ein Jahr", () => {
    assert.equal(widerrufBis("2026-12-18"), "2027-01-01");
    assert.match(sql, /verzicht_monate BETWEEN 0 AND 12/);
    assert.match(sql, /kaution <= 3 \* kaltmiete/);
  });
  test("entsteht auch mit Namen, die die Schrift nicht kennt", async () => {
    const mv = {
      email: "a@b.de", person: { vollerName: "Łucja Şahin-Nguyễn", anschriftVorher: "Weg 1, 1000 Đà Nẵng", mobil: "+491511", geburtsdatum: "2001-01-01", geburtsort: "Łódź" },
      einheit: { zimmer: "1.5" }, vertrag: { beginn: "2027-02-01", datum: "2026-12-18", kuendigungsverzichtMonate: 12 },
      miete: { gesamt: 690, kalt: 600, nebenkosten: 90 }, kaution: { betrag: 1200, raten: 3 },
    };
    const pdf = await mietvertrag(mv, { zahlbarBis: "2027-01-25", ersteMiete: 690, rate: 400, referenz: "W9-7KQ2M", besichtigt: false, freigabe: { am: "x" }, unterschrift: null });
    assert.ok(pdf.length > 3000);
  });
});

describe("GiroCode", () => {
  test("elf Zeilen, Betrag mit Punkt, IBAN ohne Leerzeichen", () => {
    const z = girocode({ name: "STIG", iban: "DE00 1234", bic: "X", betrag: 1090, zweck: "W9-7KQ2M" }).split("\n");
    assert.equal(z.length, 11);
    assert.equal(z[6], "DE001234");
    assert.equal(z[7], "EUR1090.00");
    assert.equal(z[10], "W9-7KQ2M");
  });
});

describe("Wer wohin darf", () => {
  test("Mieter kommen nicht an die Buchungsverwaltung", () => {
    for (const p of ["/buchungen", "/api/buchungen"]) {
      assert.equal(darf(p, "mieter", "GET"), false);
      assert.equal(darf(p, "mieter", "POST"), false);
      assert.equal(darf(p, "lesen", "POST"), false);
    }
    assert.match(lies("../app/api/buchungen/route.ts"), /rolle !== "verwalter"/);
  });
  test("jeder Text liegt auf Deutsch und Englisch vor", () => {
    for (const [k, v] of Object.entries(BUCHUNG.en)) assert.ok(v && k in BUCHUNG.de, k);
  });
});
