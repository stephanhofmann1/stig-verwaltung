import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

/*
  Klickwege (01.12.2026).

  Beim Durchklicken der ganzen Plattform liefen alle Seiten fehlerfrei --
  aber viele Wege endeten: Der Name in den Rückständen führte nicht zum
  Mieter, die Akte nicht zum Mietverhältnis, Einheit, Haus und
  Mietverhältnis zeigten keine Vorgänge, Fristen und Leerstand im Cockpit
  waren stumm, und einem Vorgang ließ sich kein Haus zuordnen. Diese Tests
  halten die Wege offen.
*/

const lies = (pfad: string) => readFileSync(new URL(pfad, import.meta.url), "utf8");

describe("Rückstände führen zum Mieter", () => {
  test("in der Liste der Fälle", () => {
    assert.match(lies("../components/MahnZeile.tsx"), /href=\{`\/mietverhaeltnis\/\$\{z\.mietverhaeltnis_id\}`\}/);
  });
  test("in der Tabelle 'nur beobachten'", () => {
    assert.match(lies("../app/mahnwesen/page.tsx"), /href=\{`\/mietverhaeltnis\/\$\{r\.mietverhaeltnis_id\}`\}/);
  });
  test("offene Monate am Mietverhältnis führen zu den Rückständen", () => {
    assert.match(lies("../app/mietverhaeltnis/[id]/page.tsx"), /<Link href="\/mahnwesen" className="marker"/);
  });
});

describe("Vorgänge stehen dort, wozu sie gehören", () => {
  test("Einheit, Haus und Mietverhältnis zeigen ihre Vorgänge aus derselben Abfrage", () => {
    const lib = lies("../lib/vorgangsliste.ts");
    for (const [seite, fn] of [
      ["../app/einheit/[id]/page.tsx", "vorgaengeZurEinheit"],
      ["../app/objekt/[id]/page.tsx", "offeneVorgaengeZumObjekt"],
      ["../app/mietverhaeltnis/[id]/page.tsx", "vorgaengeZumMietverhaeltnis"],
    ] as const) {
      const q = lies(seite);
      assert.match(q, new RegExp(`${fn}\\(`), `${seite} lädt ${fn} nicht`);
      assert.match(q, /<VorgangKurzliste/, `${seite} zeigt keine Vorgänge`);
      assert.match(lib, new RegExp(`export async function ${fn}`));
    }
    // Alle über VORGANG_ZEILE_SQL -- eine Darstellung, eine Abfrage.
    assert.equal(lib.match(/\$\{VORGANG_ZEILE_SQL\}/g)?.length, 3);
  });

  test("am Mietverhältnis nur, was seit dem Einzug an der Einheit hängt", () => {
    assert.match(lies("../lib/vorgangsliste.ts"), /v\.einheit_id = \$2 AND v\.angelegt_am >= \$3::date/);
  });

  test("'Neuer Vorgang' bringt mit, was die Seite weiss", () => {
    const nv = lies("../components/NeuerVorgang.tsx");
    // Beim Ausfüllen mit KI und beim Selbst-Ausfüllen.
    assert.equal(nv.match(/mitVorlage\(/g)?.length, 4, "mitVorlage: Definition, Öffnen, KI, selbst");
    assert.match(lies("../app/mietverhaeltnis/[id]/page.tsx"), /kontakt_name: kopf\.mieter/);
  });
});

describe("Die Akte führt weiter", () => {
  const seite = lies("../app/vorgang/[id]/page.tsx");
  const route = lies("../app/api/vorgang/[id]/route.ts");

  test("vom Kontakt zu seinem Mietverhältnis", () => {
    assert.match(seite, /<dt>Mietverhältnis<\/dt>/);
    assert.match(seite, /href=\{`\/mietverhaeltnis\/\$\{mietverhaeltnis\.id\}`\}/);
  });

  test("Haus und Einheit lassen sich zuordnen -- mit Vorschlag aus dem Mietverhältnis", () => {
    assert.match(seite, /<ZuordnungWahl/);
    assert.match(seite, /vorschlag=\{\s*!kopf\.objekt_id && mietverhaeltnis/);
  });

  test("die Zuordnung prüft, ob Einheit und Haus zusammenpassen, und protokolliert", () => {
    const zu = route.slice(route.indexOf("async function ordneZu"));
    assert.match(zu, /Einheit und Haus passen nicht zusammen/);
    assert.match(zu, /'vorgang_zuordnung_geaendert'/);
    assert.match(zu, /FOR UPDATE OF v/);
    // Die Zuordnung geht nicht durch pruefeAenderung() -- sie ist kein
    // Status-, Kategorie- oder Sperrwechsel.
    assert.ok(route.indexOf("return ordneZu(") < route.indexOf("pruefeAenderung(ist"));
  });

  test("die Änderungen der Akte nennen Empfänger und Zuordnung", () => {
    assert.match(seite, /"entwurf_empfaenger_geaendert"/);
    assert.match(seite, /"vorgang_zuordnung_geaendert"/);
  });
});

describe("Cockpit: Fristen und Leerstand haben ein Ziel", () => {
  test("Fristen mit Haus führen zum Haus, ohne Haus bleiben sie stumm", () => {
    const f = lies("../components/CockpitFristen.tsx");
    assert.match(f, /f\.objekt_id && !ohneZiel \? \(\s*<Link\s+href=\{`\/objekt\/\$\{f\.objekt_id\}`\}/);
    assert.match(lies("../lib/kennzahlen.ts"), /haengt_an,\s*objekt_id\s*FROM frist/);
  });

  test("Leerstand führt zur Einheit -- die Kennung kommt aus der Verwaltung, nicht aus verfuegbarkeit()", () => {
    const l = lies("../components/CockpitLeerstand.tsx");
    assert.match(l, /href=\{`\/einheit\/\$\{id\}`\}/);
    assert.match(lies("../app/cockpit/page.tsx"), /<CockpitLeerstand lage=\{d\.leerstand\} ziele=\{einheitZiele\} \/>/);
    // Zweimal derselbe Name im selben Haus: lieber kein Verweis als ein falscher.
    assert.match(l, /ziel\.set\(k, ziel\.has\(k\) \? null : z\.id\)/);
  });

  test("das Haus zeigt seine Fristen", () => {
    assert.match(lies("../app/objekt/[id]/page.tsx"), /<FristRegister fristen=\{fristen\} ohneZiel \/>/);
  });
});
