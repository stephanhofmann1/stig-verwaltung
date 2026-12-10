import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";

import {
  auftrag,
  baueAuftrag,
  deuteStand,
  guthaben,
  istAbgeschlossen,
  leseAuftrag,
  LxpFehler,
  uebermittle,
  type Transport,
} from "../lib/letterxpress";
import {
  aktenBezeichnung,
  anschriftAusPdf,
  anschriftZeilen,
  artAusVorgang,
  briefText,
  empfaengerName,
  ORDNER_POSTAUSGANG,
  waehleMietverhaeltnis,
  darfProbelauf,
  darfVersenden,
  fensterZeilen,
  pruefeAnschrift,
  pruefePdf,
} from "../lib/briefe";
import {
  ANSCHRIFT_ERSTE_ZEILE,
  ANSCHRIFT_ERSTE_ZEILE_EINSCHREIBEN,
  ANSCHRIFT_MAX_ZEILEN_EINSCHREIBEN,
  ANSCHRIFT_ZEILENABSTAND,
  FENSTER,
  SEITE,
  setzeBrief,
} from "../lib/briefsatz";

/**
 * Briefversand über LetterXpress.
 *
 * Geprüft wird, was über Geld und Zugang entscheidet:
 *   - was an LetterXpress geht (Einschreiben-Code, Prüfsumme)
 *   - wann ein Brief verbindlich hinaus darf
 *   - ob die Anschrift im Fenster steht und dort auch gelesen wird
 *   - wie eine Antwort in einen Status übersetzt wird
 * Es geht dabei nichts an LetterXpress: Der Transport ist ersetzt.
 */

const zugang = { benutzer: "probe", schluessel: "geheim" };

describe("Auftrag an LetterXpress", () => {
  const pdf = new TextEncoder().encode("%PDF-1.7 probe");

  test("Einwurf-Einschreiben ist r1, Übergabe r2, ohne Einschreiben fehlt das Feld", () => {
    const o = { farbe: true, duplex: true, notiz: "x" };
    assert.equal(baueAuftrag(pdf, { ...o, einschreiben: "einwurf" }).letter.registered, "r1");
    assert.equal(baueAuftrag(pdf, { ...o, einschreiben: "uebergabe" }).letter.registered, "r2");
    assert.equal("registered" in baueAuftrag(pdf, { ...o, einschreiben: "kein" }).letter, false);
  });

  test("die Prüfsumme ist der MD5 der Base64-Zeichenkette, nicht der Datei", () => {
    const l = baueAuftrag(pdf, { farbe: false, duplex: false, einschreiben: "kein", notiz: "" }).letter;
    const b64 = Buffer.from(pdf).toString("base64");
    assert.equal(l.base64_file, b64);
    assert.equal(l.base64_file_checksum, createHash("md5").update(b64).digest("hex"));
    assert.notEqual(l.base64_file_checksum, createHash("md5").update(pdf).digest("hex"));
  });

  test("Versand immer national -- Einschreiben gibt es nur im Inland", () => {
    const l = baueAuftrag(pdf, { farbe: true, duplex: true, einschreiben: "einwurf", notiz: "" }).letter;
    assert.deepEqual(l.specification, { color: "4", mode: "duplex", shipping: "national" });
  });

  test("die Notiz wird auf 255 Zeichen gekürzt", () => {
    const l = baueAuftrag(pdf, { farbe: true, duplex: true, einschreiben: "kein", notiz: "x".repeat(400) }).letter;
    assert.equal((l.notice as string).length, 255);
  });

  test("Anmeldung und Modus stehen im Körper, auch beim Abfragen", async () => {
    type Koerper = { auth: { mode: string }; letter: { registered?: string } };
    const gesehen: { methode: string; pfad: string; koerper: Koerper }[] = [];
    const t: Transport = async (methode, pfad, koerper) => {
      gesehen.push({ methode, pfad, koerper: koerper as Koerper });
      if (pfad === "/balance") return { data: { balance: 54.89, currency: "EUR" } };
      return { data: { id: 6035143, status: "queue", items: [{ amount: "4.22", address: "A\nB" }] } };
    };
    assert.deepEqual(await guthaben(zugang, t), { betrag: 54.89, waehrung: "EUR" });
    await uebermittle(zugang, pdf, { farbe: true, duplex: true, einschreiben: "einwurf", notiz: "" }, "test", t);
    await auftrag(zugang, 6035143, "live", t);
    assert.equal(gesehen[0].methode, "GET");
    assert.deepEqual(gesehen[0].koerper.auth, { username: "probe", apikey: "geheim", mode: "live" });
    assert.equal(gesehen[1].koerper.auth.mode, "test");
    assert.equal(gesehen[1].koerper.letter.registered, "r1");
    assert.equal(gesehen[2].pfad, "/printjobs/6035143");
  });

  test("ohne Auftragsnummer gilt die Übermittlung als ungewiss", async () => {
    const t: Transport = async () => ({ data: {} });
    await assert.rejects(
      uebermittle(zugang, pdf, { farbe: true, duplex: true, einschreiben: "kein", notiz: "" }, "live", t),
      (e: unknown) => e instanceof LxpFehler && e.ungewiss,
    );
  });
});

describe("Antworten lesen", () => {
  test("Kosten werden über die Positionen summiert, auf Cent gerundet", () => {
    const s = leseAuftrag({ data: { id: 1, status: "queue", items: [{ amount: "4.22" }, { amount: 0.11 }] } });
    assert.equal(s.kosten, 4.33);
    assert.equal(s.jobId, 1);
  });

  test("zugestellt nur, wenn die Post es sagt -- 'nicht zugestellt' ist das Gegenteil", () => {
    const basis = { jobId: 1, kosten: null, erkannteAnschrift: null };
    assert.equal(
      deuteStand({ ...basis, lxpStatus: "done", sendungsnummer: "RC1DE", zustellstatus: "Die Sendung wurde am 20.11.2026 zugestellt." }),
      "zugestellt",
    );
    assert.equal(
      deuteStand({ ...basis, lxpStatus: "done", sendungsnummer: "RC1DE", zustellstatus: "Die Sendung konnte nicht zugestellt werden." }),
      "versendet",
    );
    assert.equal(deuteStand({ ...basis, lxpStatus: "queue", sendungsnummer: null, zustellstatus: null }), "uebermittelt");
    assert.equal(deuteStand({ ...basis, lxpStatus: "canceled", sendungsnummer: null, zustellstatus: null }), "fehler");
  });

  test("abgeschlossen sind zugestellt, fehler, verworfen", () => {
    assert.ok(istAbgeschlossen("zugestellt"));
    assert.ok(!istAbgeschlossen("versendet"));
  });
});

describe("Wann ein Brief hinaus darf", () => {
  const live = { modus: "live" as const };

  test("ohne Probelauf kein Versand", () => {
    const p = darfVersenden({ status: "entwurf", probe_job_id: null }, live);
    assert.equal(p.ok, false);
    assert.match(p.grund!, /Probelauf/);
  });

  test("im Testmodus des Zugangs kein verbindlicher Versand", () => {
    const p = darfVersenden({ status: "entwurf", probe_job_id: "7" }, { modus: "test" });
    assert.equal(p.ok, false);
    assert.match(p.grund!, /Live/);
  });

  test("ein übermittelter Brief geht nicht ein zweites Mal", () => {
    for (const status of ["wird_uebermittelt", "uebermittelt", "versendet", "zugestellt", "fehler", "verworfen"]) {
      assert.equal(darfVersenden({ status, probe_job_id: "7" }, live).ok, false, status);
    }
  });

  test("ohne Zugang weder Probe noch Versand", () => {
    assert.equal(darfVersenden({ status: "entwurf", probe_job_id: "7" }, null).ok, false);
    assert.equal(darfProbelauf({ status: "entwurf" }, null).ok, false);
  });

  test("Entwurf, geprobt, Zugang live: darf", () => {
    assert.equal(darfVersenden({ status: "entwurf", probe_job_id: 7 }, live).ok, true);
  });
});

describe("Anschrift", () => {
  test("Inlandsanschrift mit Postleitzahl in der letzten Zeile", () => {
    assert.ok(pruefeAnschrift(["Frau Ruth Naumer", "Welserstraße 10", "67063 Ludwigshafen"]).ok);
    assert.equal(pruefeAnschrift(["Frau Ruth Naumer"]).ok, false);
    assert.equal(pruefeAnschrift(["Herr X", "Rue 1", "75001 Paris", "FRANKREICH"]).ok, false);
    assert.equal(pruefeAnschrift(["a", "b", "c", "d", "e", "f", "12345 Ort"]).ok, false);
  });

  test("anschriftZeilen räumt Leerzeilen und Mehrfachleerzeichen weg", () => {
    assert.deepEqual(anschriftZeilen(" A  B \r\n\n C \n"), ["A B", "C"]);
  });

  test("fensterZeilen liest die Anschriftzone, nicht die Rücksendeangabe darüber", () => {
    const h = SEITE.hoehe;
    const zeilen = fensterZeilen([
      { str: "STIG · Am Henninger Turm 10", x: 71, y: h - 138 },
      { str: "Herrn", x: 71, y: h - 190 },
      { str: "Max Muster", x: 100, y: h - 190.5 },
      { str: "Musterweg 1", x: 71, y: h - 202.5 },
      { str: "12345 Musterstadt", x: 71, y: h - 215 },
      { str: "12.11.2026", x: 500, y: h - 190 },
      { str: "Betreff", x: 71, y: h - 300 },
    ]);
    assert.deepEqual(zeilen, ["Herrn Max Muster", "Musterweg 1", "12345 Musterstadt"]);
  });

  test("die Fenstergrenzen sind DIN 5008 Form B", () => {
    const mm = (pt: number) => Math.round((pt / 72) * 25.4 * 10) / 10;
    assert.equal(mm(FENSTER.oben), 45);
    assert.equal(mm(FENSTER.anschriftOben), 62.7);
    assert.equal(mm(FENSTER.unten), 90);
    assert.equal(mm(FENSTER.links), 20);
  });
});

describe("Gesetzter Brief", () => {
  const daten = {
    absender: ["STIG Immobilien eGbR", "Am Henninger Turm 10", "60599 Frankfurt am Main"],
    empfaenger: ["Frau Ruth Naumer", "Welserstraße 10", "67063 Ludwigshafen"],
    datum: "23.11.2026",
    betreff: "Mahnung – Miete EG rechts",
    text: "Guten Tag Frau Naumer,\n\ndie Miete ist offen: 640,00 € (§ 556b BGB).\n\nMit freundlichen Grüßen",
    unterzeichner: "STIG Immobilien eGbR",
  };

  test("was gesetzt wird, steht im Fenster und wird dort wieder gelesen", async () => {
    const pdf = await setzeBrief(daten);
    assert.deepEqual(await anschriftAusPdf(pdf), daten.empfaenger);
    const befund = await pruefePdf(pdf);
    assert.equal(befund.ok, true, befund.grund);
    assert.equal(befund.seiten, 1);
  });

  test("ein langer Text läuft auf eine zweite Seite", async () => {
    const pdf = await setzeBrief({ ...daten, text: Array(80).fill("Ein Absatz mit etwas Text darin.").join("\n\n") });
    assert.ok(((await pruefePdf(pdf)).seiten ?? 0) >= 2);
  });

  test("Zeichen außerhalb der Schrift brechen den Satz nicht ab", async () => {
    await setzeBrief({ ...daten, text: "Danke 🙂 – „Zitat“ … ✓" });
  });

  test("eine Anschrift mit sieben Zeilen wird nicht gesetzt", async () => {
    await assert.rejects(setzeBrief({ ...daten, empfaenger: ["1", "2", "3", "4", "5", "6", "12345 Ort"] }));
  });

  test("eine PDF ohne Anschrift im Fenster wird abgewiesen", async () => {
    const pdf = await setzeBrief({ ...daten, empfaenger: ["nur", "12345 Ort"] });
    // Anschrift absichtlich falsch: eine Zeile reicht nicht. Die Prüfung
    // nennt, was sie gelesen hat.
    const ohne = await pruefePdf(await setzeBrief({ ...daten, empfaenger: ["Ohne Postleitzahl", "Irgendwo"] }));
    assert.equal(ohne.ok, false);
    assert.match(ohne.grund!, /Postleitzahl/);
    assert.equal((await pruefePdf(pdf)).ok, true);
  });

  test("keine PDF: abgewiesen, ohne zu werfen", async () => {
    const b = await pruefePdf(new TextEncoder().encode("GIF89a"));
    assert.equal(b.ok, false);
  });
});

describe("Einschreiben: die Anschrift steht unter dem Vermerk der Post", () => {
  // LetterXpress druckt den Einschreibevermerk etwa 50 bis 67 mm von oben
  // ins Anschriftfeld (gemessen in der Vorschau von LetterXpress). Was dort
  // steht, verschwindet darunter.
  const VERMERK_UNTEN_MM = 67.5;
  const mm = (pt: number) => (pt / 72) * 25.4;
  // Oberkante einer Zeile: Grundlinie minus Versalhöhe (Helvetica 10 pt).
  const oberkante = (grundlinie: number) => mm(grundlinie - 10 * 0.72);
  const daten = {
    absender: ["Vermieterin Muster", "Absenderweg 1", "60000 Frankfurt am Main"],
    empfaenger: ["Frau", "Erika Mustermann", "Musterweg 1", "12345 Musterstadt"],
    datum: "23.11.2026",
    betreff: "Mahnung – Miete EG rechts",
    text: "Guten Tag Frau Mustermann,\n\ndie Miete ist offen.\n\nMit freundlichen Grüßen",
    unterzeichner: "Vermieterin Muster",
  };

  test("an der alten Stelle läge die erste Zeile unter dem Vermerk", () => {
    assert.ok(oberkante(ANSCHRIFT_ERSTE_ZEILE) < VERMERK_UNTEN_MM);
  });

  test("eine Zeile tiefer steht sie frei, die fünfte noch im Fenster", () => {
    assert.ok(oberkante(ANSCHRIFT_ERSTE_ZEILE_EINSCHREIBEN) > VERMERK_UNTEN_MM);
    const letzte = ANSCHRIFT_ERSTE_ZEILE_EINSCHREIBEN
      + (ANSCHRIFT_MAX_ZEILEN_EINSCHREIBEN - 1) * ANSCHRIFT_ZEILENABSTAND;
    assert.ok(letzte <= FENSTER.unten);
  });

  test("gesetzt und im Fenster wieder gelesen", async () => {
    const pdf = await setzeBrief({ ...daten, einschreiben: true });
    assert.deepEqual(await anschriftAusPdf(pdf), daten.empfaenger);
    const befund = await pruefePdf(pdf);
    assert.equal(befund.ok, true, befund.grund);
  });

  test("fünf Zeilen passen, sechs nicht", async () => {
    const fuenf = ["Frau", "Erika Mustermann", "c/o Muster", "Musterweg 1", "12345 Musterstadt"];
    const pdf = await setzeBrief({ ...daten, einschreiben: true, empfaenger: fuenf });
    assert.deepEqual(await anschriftAusPdf(pdf), fuenf);
    await assert.rejects(
      setzeBrief({ ...daten, einschreiben: true, empfaenger: ["Frau", ...fuenf] }),
      /höchstens 5/,
    );
  });

  test("ein einfacher Brief bleibt, wie er war: sechs Zeilen ab 190 pt", async () => {
    const sechs = ["Frau", "Erika Mustermann", "c/o Muster", "Hinterhaus", "Musterweg 1", "12345 Musterstadt"];
    const pdf = await setzeBrief({ ...daten, empfaenger: sechs });
    assert.deepEqual(await anschriftAusPdf(pdf), sechs);
  });

  test("Mahnung und Erinnerung aus dem Vorgang gehen mit Einschreiben in den Satz", () => {
    const s = readFileSync(new URL("../lib/briefe.ts", import.meta.url), "utf8");
    assert.match(s, /einschreiben: einschreiben !== "kein",\s*\}\);/);
  });
});

describe("Aus dem Mahnwesen", () => {
  test("Briefart aus Vorgang und Betreff", () => {
    assert.equal(artAusVorgang("mahnwesen", "Mahnung -- Miete Zimmer 3"), "mahnung");
    assert.equal(artAusVorgang("mahnwesen", "Zahlungserinnerung -- Miete Zimmer 3"), "zahlungserinnerung");
    assert.equal(artAusVorgang("handwerker", "Mahnung"), "sonstiges");
  });

  test("der Doppelstrich der Mail wird im Brief ein Gedankenstrich", () => {
    assert.equal(briefText("offen -- bitte zahlen\n\n\n\nGruß"), "offen – bitte zahlen\n\nGruß");
  });
});

describe("Verdrahtung", () => {
  const sh = readFileSync(new URL("../../aufgaben.sh", import.meta.url), "utf8");
  const sql = readFileSync(new URL("../../db/044_briefversand.sql", import.meta.url), "utf8");

  test("der Zeitplaner fragt den Briefstatus ab", () => {
    assert.match(sh, /anstossen briefstatus/);
  });

  test("ohne Freigabe kein Auftrag -- auch nicht durch einen Programmfehler", () => {
    assert.match(sql, /brief_auftrag_braucht_freigabe/);
    assert.match(sql, /brief_einmal_live/);
  });

  test("RLS ist erzwungen, nicht nur eingeschaltet", () => {
    assert.match(sql, /ALTER TABLE brief FORCE\s+ROW LEVEL SECURITY/);
    assert.match(sql, /ALTER TABLE briefzugang FORCE\s+ROW LEVEL SECURITY/);
  });
});

describe("Ablage versandter Briefe (db/046)", () => {
  test("Empfängername: Anredezeile übersprungen, Anrede vor dem Namen gekürzt", () => {
    assert.equal(empfaengerName(["Herrn", "Max Mustermann", "Weg 1", "35390 Gießen"]), "Max Mustermann");
    assert.equal(empfaengerName(["Herrn Waldemar Biskup", "Ludwigstraße 39"]), "Waldemar Biskup");
    assert.equal(empfaengerName(["Frau Erika Beispiel", "Weg 1"]), "Erika Beispiel");
    assert.equal(empfaengerName(["Familie Müller", "Weg 1"]), "Familie Müller");
  });

  const kandidaten = [
    { id: "alt", name: "Max Mustermann", beginn: "2024-01-01", ende: "2025-06-30" },
    { id: "neu", name: "Max Mustermann", beginn: "2025-07-01", ende: null },
    { id: "erika", name: "Erika Beispiel", beginn: "2023-01-01", ende: null },
    { id: "jan", name: "Jan Beispiel", beginn: "2023-05-01", ende: null },
    { id: "weiss", name: "Jürgen Weiß", beginn: "2020-01-01", ende: null },
  ];
  const heute = "2026-12-08";

  test("derselbe Mieter zweimal: das laufende Mietverhältnis gewinnt", () => {
    assert.equal(waehleMietverhaeltnis(["Herrn", "Max Mustermann", "Weg 1"], kandidaten, heute), "neu");
  });

  test("der Vorname entscheidet zwischen zwei Mietern gleichen Namens", () => {
    assert.equal(waehleMietverhaeltnis(["Frau Erika Beispiel", "Weg 1"], kandidaten, heute), "erika");
  });

  test("zwei verschiedene Mieter passen gleich gut: lieber keine Zuordnung als eine falsche", () => {
    assert.equal(waehleMietverhaeltnis(["Familie Beispiel", "Weg 1"], kandidaten, heute), null);
  });

  test("ohne passenden Nachnamen keine Zuordnung -- der Vorname allein reicht nicht", () => {
    assert.equal(waehleMietverhaeltnis(["Herrn Max Beispielmann", "Weg 1"], kandidaten, heute), null);
    assert.equal(waehleMietverhaeltnis(["Herrn", "Unbekannt Person"], kandidaten, heute), null);
  });

  test("ß und Umlaute: Weiß und Weiss sind derselbe Nachname", () => {
    assert.equal(waehleMietverhaeltnis(["Herrn", "Jürgen Weiss", "Weg 1"], kandidaten, heute), "weiss");
  });

  test("Bezeichnung in den Akten: Empfänger, Anlass, Versandtag in deutscher Zeit", () => {
    assert.equal(
      aktenBezeichnung({
        betreff: "Brief_Awolin_Zustimmung_Mietkaution_2026-12-07.pdf",
        empfaenger: "Herrn\nMax Awolin\nWeg 1\n35390 Gießen",
        // 23:21 Uhr UTC ist 0:21 Uhr in Gießen -- schon der 8. Dezember.
        uebermittelt_am: "2026-12-07T23:21:00Z",
      }),
      "Brief an Max Awolin: Zustimmung Mietkaution (versendet 08.12.2026)",
    );
  });

  test("Ordner und Migration passen zusammen", () => {
    const sql = readFileSync(new URL("../../db/046_brief_akten.sql", import.meta.url), "utf8");
    assert.equal(ORDNER_POSTAUSGANG, "Korrespondenz/Postausgang");
    assert.match(sql, /'postausgang'/);
    assert.match(sql, /REFERENCES dokument \(id, mandant_id\)/);
  });
});
