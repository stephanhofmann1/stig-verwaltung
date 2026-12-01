import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fristAngabe, lageDesVorgangs, vorTagen, type LageEingabe } from "../lib/vorgangslage";
import { entwurfNachziehbar } from "../lib/vorgangstatus";
import { heuteIso, listenzeit, tageZwischen, verlaufszeit, zeitpunkt } from "../lib/formate";

/*
  Die Vorgangsakte und die Vorgangsliste, neu geordnet am 01.12.2026.

  Anlass: Die Akte "Angebot" mit fuenf Mails war auf stig-immobilien.de
  10.800 Pixel lang, "Erledigt" stand ganz unten, und der Zustand des
  Vorgangs war in vier Kaesten an vier Stellen erklaert. Die Tests hier
  halten die drei Zusagen der Neuordnung fest:

    1. Ein Satz sagt, was dran ist -- und zwar der richtige
       (lageDesVorgangs).
    2. Die Bedienung steht oben, die Angaben daneben; der Entwurf bleibt
       vor dem Verlauf (Quelltextproben unten).
    3. Zeiten stehen in deutscher Zeit, nicht in UTC.
*/

const GRUND: LageEingabe = {
  status: "offen",
  heikel: false,
  offeneEntwuerfe: 0,
  kontakt: "Jonas Becker",
  letzte: { richtung: "ein", tag: "2026-11-30" },
  ohneAntwortGrund: null,
  keinEntwurfGrund: null,
  nachziehbar: true,
  heute: "2026-12-01",
};

describe("lageDesVorgangs: ein Satz, was dran ist", () => {
  test("ein Entwurf schlaegt alles andere", () => {
    // Auch ein heikler, wartender Vorgang: Liegt ein Entwurf, ist die
    // Freigabe die Arbeit, die mit einem Klick erledigt ist.
    const l = lageDesVorgangs({ ...GRUND, offeneEntwuerfe: 1, heikel: true, status: "wartet" });
    assert.equal(l.art, "entscheiden");
    assert.equal(l.titel, "Antwort liegt bereit");
    assert.match(l.text ?? "", /Jonas Becker/);
  });

  test("mehrere Entwuerfe werden gezaehlt", () => {
    assert.equal(
      lageDesVorgangs({ ...GRUND, offeneEntwuerfe: 2 }).titel,
      "2 Antworten liegen bereit",
    );
  });

  test("erledigt -- mit und ohne Grund", () => {
    assert.deepEqual(lageDesVorgangs({ ...GRUND, status: "erledigt" }), {
      art: "erledigt",
      titel: "Erledigt",
      text: null,
    });
    const l = lageDesVorgangs({
      ...GRUND,
      status: "erledigt",
      ohneAntwortGrund: "Nur zur Kenntnis.",
    });
    assert.equal(l.titel, "Ohne Antwort geschlossen");
    assert.equal(l.text, "Nur zur Kenntnis.");
  });

  test("erledigt mit liegengebliebenem Entwurf: erledigt, mit Hinweis", () => {
    // "Ohne Antwort schliessen" verwirft offene Entwuerfe, der
    // Statusschalter nicht. Der Vorgang ist trotzdem erledigt -- und die
    // Lage sagt, dass oben noch ein Entwurf steht.
    const l = lageDesVorgangs({ ...GRUND, status: "erledigt", offeneEntwuerfe: 1 });
    assert.equal(l.art, "erledigt");
    assert.match(l.text ?? "", /Entwurf liegt noch/);
  });

  test("wartet: auf wen und seit wann", () => {
    const l = lageDesVorgangs({
      ...GRUND,
      status: "wartet",
      letzte: { richtung: "aus", tag: "2026-11-19" },
    });
    assert.equal(l.art, "warten");
    assert.equal(l.titel, "Wartet auf Jonas Becker");
    assert.equal(l.text, "Unsere letzte Nachricht ging vor 12 Tagen hinaus.");
  });

  test("heikel und offen: selbst beantworten", () => {
    const l = lageDesVorgangs({ ...GRUND, heikel: true });
    assert.equal(l.art, "handeln");
    assert.equal(l.titel, "Selbst beantworten");
  });

  test("der Grund, warum kein Entwurf entstand, steht in der Lage", () => {
    // Das Schweigen vom 03.11.2026: Die Automatik hoerte still auf. Der
    // Grund darf nicht nur im Aufklappbaren stehen.
    const l = lageDesVorgangs({ ...GRUND, keinEntwurfGrund: "Kategorie Werbung." });
    assert.equal(l.titel, "Kein Entwurf");
    assert.equal(l.text, "Kategorie Werbung.");
  });

  test("neue Nachricht ohne Entwurf", () => {
    const l = lageDesVorgangs(GRUND);
    assert.equal(l.titel, "Neue Nachricht von Jonas Becker");
    assert.match(l.text ?? "", /Entwurf schreiben/);
    assert.equal(
      lageDesVorgangs({ ...GRUND, nachziehbar: false }).text,
      "Noch nicht beantwortet.",
    );
  });

  test("beantwortet, aber noch offen", () => {
    const l = lageDesVorgangs({ ...GRUND, letzte: { richtung: "aus", tag: "2026-12-01" } });
    assert.equal(l.art, "still");
    assert.match(l.text ?? "", /Wartet/);
  });

  test("ohne Nachricht", () => {
    assert.equal(lageDesVorgangs({ ...GRUND, letzte: null }).titel, "Noch keine Nachricht");
  });

  test("ohne Kontakt", () => {
    assert.equal(lageDesVorgangs({ ...GRUND, kontakt: null }).titel, "Neue Nachricht");
    assert.equal(
      lageDesVorgangs({ ...GRUND, kontakt: "  ", status: "wartet" }).titel,
      "Wartet auf Antwort",
    );
  });

  test("vorTagen", () => {
    assert.equal(vorTagen("2026-12-01", "2026-12-01"), "heute");
    assert.equal(vorTagen("2026-11-30", "2026-12-01"), "gestern");
    assert.equal(vorTagen("2026-11-28", "2026-12-01"), "vor 3 Tagen");
  });
});

describe("fristAngabe", () => {
  const heute = "2026-12-01";
  test("in wenigen Tagen draengt sie", () => {
    assert.deepEqual(fristAngabe("2026-12-05", heute), {
      text: "Frist 05.12. – in 4 Tagen",
      rest: "in 4 Tagen",
      draengt: true,
      vorbei: false,
    });
  });
  test("heute, morgen, vorbei", () => {
    assert.equal(fristAngabe("2026-12-01", heute).text, "Frist heute");
    assert.equal(fristAngabe("2026-12-02", heute).text, "Frist morgen");
    const v = fristAngabe("2026-11-28", heute);
    assert.equal(v.text, "Frist 28.11. – seit 3 Tagen vorbei");
    assert.equal(v.vorbei, true);
    assert.equal(fristAngabe("2026-11-30", heute).rest, "seit gestern vorbei");
  });
  test("weit weg draengt nicht, im naechsten Jahr mit Jahreszahl", () => {
    assert.equal(fristAngabe("2026-12-20", heute).draengt, false);
    assert.equal(fristAngabe("2027-02-01", heute).text, "Frist 01.02.2027");
  });
});

describe("entwurfNachziehbar: eine Regel, zwei Fragende", () => {
  const ja = {
    heikel: false,
    kategorie: "handwerker",
    offene_entwuerfe: 0,
    hat_eingang: true,
    ohne_antwort_grund: null,
  };
  test("der Normalfall", () => assert.equal(entwurfNachziehbar(ja), true));
  test("nein bei heikel, Entwurf, ohne Eingang, Werbung, heikler Kategorie, ohne Antwort", () => {
    assert.equal(entwurfNachziehbar({ ...ja, heikel: true }), false);
    assert.equal(entwurfNachziehbar({ ...ja, offene_entwuerfe: 1 }), false);
    assert.equal(entwurfNachziehbar({ ...ja, hat_eingang: false }), false);
    assert.equal(entwurfNachziehbar({ ...ja, kategorie: "werbung" }), false);
    assert.equal(entwurfNachziehbar({ ...ja, kategorie: "behoerde" }), false);
    assert.equal(entwurfNachziehbar({ ...ja, kategorie: "mahnwesen" }), false);
    assert.equal(entwurfNachziehbar({ ...ja, ohne_antwort_grund: "zur Kenntnis" }), false);
  });
  test("die Route und die Akte fragen beide diese Funktion", () => {
    const route = readFileSync(new URL("../app/api/vorgang/[id]/route.ts", import.meta.url), "utf8");
    const seite = readFileSync(new URL("../app/vorgang/[id]/page.tsx", import.meta.url), "utf8");
    assert.match(route, /entwurfNachziehbar\(v\)/);
    assert.match(seite, /entwurfNachziehbar\(\{/);
    assert.doesNotMatch(route, /v\.kategorie !== "werbung"/, "die Regel steht wieder doppelt");
  });
});

describe("Zeiten in deutscher Zeit", () => {
  test("eine Mail von 12:39 in Berlin steht mit 12:39 da, nicht mit 11:39", () => {
    // Genau dieser Versatz stand bis zum 01.12.2026 in der Akte.
    assert.equal(zeitpunkt("2026-11-12T11:39:00Z"), "12.11.2026, 12:39");
    assert.equal(zeitpunkt("2026-07-15T11:18:00Z"), "15.07.2026, 13:18");
  });

  test("heuteIso rechnet den Tag in Deutschland", () => {
    // 23:30 UTC am 30.11. ist in Berlin schon der 1.12.
    assert.equal(heuteIso(new Date("2026-11-30T23:30:00Z")), "2026-12-01");
  });

  test("tageZwischen", () => {
    assert.equal(tageZwischen("2026-11-30", "2026-12-01"), 1);
    assert.equal(tageZwischen("2026-12-01", "2026-11-28"), -3);
  });

  test("listenzeit wie in Mail", () => {
    const jetzt = new Date("2026-12-01T10:00:00Z"); // Dienstag
    assert.equal(listenzeit("2026-12-01T05:39:00Z", jetzt), "06:39");
    assert.equal(listenzeit("2026-11-30T05:39:00Z", jetzt), "Gestern");
    assert.equal(listenzeit("2026-11-27T05:39:00Z", jetzt), "Freitag");
    assert.equal(listenzeit("2026-11-12T11:39:00Z", jetzt), "12.11.26");
  });

  test("verlaufszeit", () => {
    const jetzt = new Date("2026-12-01T10:00:00Z");
    assert.equal(verlaufszeit("2026-12-01T05:39:00Z", jetzt), "Heute, 06:39");
    assert.equal(verlaufszeit("2026-11-30T22:11:00Z", jetzt), "Gestern, 23:11");
    assert.equal(verlaufszeit("2026-11-12T11:39:00Z", jetzt), "12. Nov., 12:39");
    assert.equal(verlaufszeit("2025-11-12T11:39:00Z", jetzt), "12.11.2025");
  });
});

describe("Die Akte: Bedienung oben, Angaben daneben", () => {
  const seite = readFileSync(new URL("../app/vorgang/[id]/page.tsx", import.meta.url), "utf8");

  test("der Status steht im Kopf, vor dem Entwurf und dem Verlauf", () => {
    const status = seite.indexOf("<StatusWahl");
    assert.ok(status > 0, "der Statusschalter fehlt");
    assert.ok(
      status < seite.indexOf("<h2>Zu entscheiden</h2>"),
      "Erledigt stand bis zum 01.12.2026 9.000 Pixel unter dem Titel.",
    );
  });

  test("die Lage steht unter dem Titel", () => {
    assert.match(seite, /lageDesVorgangs\(/);
    assert.ok(seite.indexOf('className="lage"') < seite.indexOf("<h2>Zu entscheiden</h2>"));
  });

  test("der Verlauf zeigt jede Nachricht ueber <Nachricht> -- also zerlegt", () => {
    assert.match(seite, /<Nachricht\b/);
    const nachricht = readFileSync(new URL("../components/Nachricht.tsx", import.meta.url), "utf8");
    assert.match(nachricht, /zerlegeMail\(n\.koerper_text\)/);
    // Was eingeklappt wird, bleibt erreichbar.
    assert.match(nachricht, /teile\.zitat &&/);
    assert.match(nachricht, /teile\.signatur &&/);
  });

  test("die Angaben stehen in einer eigenen Spalte, nicht als Formular unter dem Verlauf", () => {
    const verlauf = seite.indexOf("<h2>Verlauf</h2>");
    const angaben = seite.indexOf('className="akte-seite"');
    assert.ok(angaben > verlauf, "die Angaben folgen dem Verlauf im Quelltext (Telefon: darunter)");
    for (const teil of ["<KategorieWahl", "<SperreWahl", "<OhneAntwort"]) {
      assert.ok(seite.indexOf(teil) > angaben, `${teil} steht nicht in den Angaben`);
    }
  });

  test("der Stand wird auf dem Server geladen, nicht nachgeholt", () => {
    // Der alte Schalter holte GET /api/vorgang/[id] nach dem Laden; die
    // Seite stand so lange ohne Herkunft und Nachziehknopf da.
    const steuerung = readFileSync(new URL("../components/VorgangSteuerung.tsx", import.meta.url), "utf8");
    assert.doesNotMatch(steuerung, /method: "GET"|fetch\(`\/api\/vorgang\/\$\{id\}`\)\s*;/);
    assert.match(seite, /kein_entwurf_grund/);
  });

  test("ein Lesezugang sieht keine Schalter", () => {
    assert.match(seite, /darfSchreiben \? \(\s*<StatusWahl/);
    assert.match(seite, /darfSchreiben \? \(\s*<KategorieWahl/);
    assert.match(seite, /darfSchreiben \? \(\s*<SperreWahl/);
  });
});

describe("Die Liste: geordnet nach dem, was zu tun ist", () => {
  const liste = readFileSync(new URL("../app/vorgaenge/page.tsx", import.meta.url), "utf8");

  test("vier Gruppen in der Reihenfolge der Arbeit, Erledigt zugeklappt", () => {
    const reihe = ['"Zu entscheiden"', '"Offen"', '"Wartet auf Antwort"', "Erledigt <span"];
    const stellen = reihe.map((r) => liste.indexOf(r));
    assert.ok(stellen.every((s) => s > 0), JSON.stringify(stellen));
    assert.deepEqual([...stellen].sort((a, b) => a - b), stellen);
    assert.match(liste, /<details className="vorgangsgruppe" data-gruppe="erledigt">/);
  });

  test("die Vorschau kommt aus der juengsten Nachricht, die kein Entwurf ist", () => {
    // Seit dem 01.12.2026 eine gemeinsame Abfrage fuer Liste, Einheit,
    // Haus und Mietverhaeltnis (lib/vorgangsliste.ts) und eine Zeile
    // (components/VorgangZeile.tsx).
    const lib = readFileSync(new URL("../lib/vorgangsliste.ts", import.meta.url), "utf8");
    const zeile = readFileSync(new URL("../components/VorgangZeile.tsx", import.meta.url), "utf8");
    assert.match(lib, /n\.status NOT IN \('verworfen', 'entwurf'\)/);
    assert.match(zeile, /vorschau\(z\.letzte_text/);
    assert.match(liste, /\$\{VORGANG_ZEILE_SQL\}/);
  });
});
