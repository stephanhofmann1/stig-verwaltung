import { test, describe } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { readFileSync } from "node:fs";
import { ohneKommentare, nurImporte } from "./quelltext";

import {
  e164,
  endungFuerMime,
  fensterOffen,
  handschlag,
  konfig,
  leseNutzlast,
  sendeText,
  signaturGueltig,
  textFuer,
  vorgangsReferenz,
  zustellungAus,
  VORGABE_VERSION,
  type Holer,
} from "../lib/whatsapp";
import {
  baueNutzertext,
  baueSystemprompt,
  erzeugeModellText,
  formatiereVerlauf,
  MINDESTLAENGE_WHATSAPP,
  type PromptLage,
} from "../lib/agent";
import { planeWhatsappEntwurf, wartendeEntwuerfe } from "../lib/whatsapp-agent";
import { EINSTELLUNGEN } from "../lib/einstellungen";

/**
 * WhatsApp über die Cloud API von Meta (lib/whatsapp.ts, 09.12.2026).
 *
 * Geprüft wird ohne Datenbank und ohne Netz: Signatur, Handschlag, das
 * Lesen der Nutzlast, die 24-Stunden-Regel, das Senden mit eingespritztem
 * fetch -- und die Zusagen, die nur im Quelltext festzuhalten sind (die
 * Signatur wird vor allem anderen geprüft; der Sofort-Entwurf sendet nicht).
 */

const lies = (p: string) => readFileSync(new URL(p, import.meta.url), "utf8");

const GEHEIM = "app-geheimnis-123";
const signiere = (roh: string, g = GEHEIM) =>
  `sha256=${createHmac("sha256", g).update(roh).digest("hex")}`;

const K = { token: "TOKEN", telefonId: "1234567890", version: "v25.0" };

/** Eine Nutzlast, wie Meta sie schickt (gekürzt auf das, was gelesen wird). */
function nutzlast(value: Record<string, unknown>, field = "messages") {
  return {
    object: "whatsapp_business_account",
    entry: [{ id: "WABA", changes: [{ field, value: { messaging_product: "whatsapp", metadata: { phone_number_id: "1234567890" }, ...value } }] }],
  };
}

describe("Signatur", () => {
  const roh = JSON.stringify(nutzlast({ messages: [] }));

  test("gültig mit dem App-Geheimnis", () => {
    assert.equal(signaturGueltig(roh, signiere(roh), GEHEIM), true);
  });

  test("Großbuchstaben im Hex sind dieselbe Signatur", () => {
    assert.equal(signaturGueltig(roh, signiere(roh).toUpperCase().replace("SHA256=", "sha256="), GEHEIM), true);
  });

  test("ein Zeichen anders im Text: ungültig", () => {
    assert.equal(signaturGueltig(roh + " ", signiere(roh), GEHEIM), false);
  });

  test("anderes Geheimnis: ungültig", () => {
    assert.equal(signaturGueltig(roh, signiere(roh, "falsch"), GEHEIM), false);
  });

  test("ohne Kopf, ohne Präfix oder ohne eingestelltes Geheimnis: nichts wird angenommen", () => {
    assert.equal(signaturGueltig(roh, null, GEHEIM), false);
    assert.equal(signaturGueltig(roh, signiere(roh).slice("sha256=".length), GEHEIM), false);
    assert.equal(signaturGueltig(roh, signiere(roh, ""), ""), false);
    assert.equal(signaturGueltig(roh, signiere(roh), undefined), false);
  });
});

describe("Handschlag", () => {
  const p = (q: string) => new URLSearchParams(q);

  test("richtiges Prüfwort: die challenge geht unverändert zurück", () => {
    assert.equal(handschlag(p("hub.mode=subscribe&hub.verify_token=geheim&hub.challenge=1158201444"), "geheim"), "1158201444");
  });

  test("falsches Prüfwort, falscher Modus oder kein Prüfwort eingestellt: abgelehnt", () => {
    assert.equal(handschlag(p("hub.mode=subscribe&hub.verify_token=falsch&hub.challenge=1"), "geheim"), null);
    assert.equal(handschlag(p("hub.mode=unsubscribe&hub.verify_token=geheim&hub.challenge=1"), "geheim"), null);
    assert.equal(handschlag(p("hub.mode=subscribe&hub.verify_token=&hub.challenge=1"), ""), null);
    assert.equal(handschlag(p("hub.mode=subscribe&hub.verify_token=x&hub.challenge=1"), undefined), null);
  });
});

describe("Nutzlast lesen", () => {
  test("Textnachricht mit Profilname und Zeitpunkt", () => {
    const { eingaenge, meldungen } = leseNutzlast(
      nutzlast({
        contacts: [{ profile: { name: "Anna Beispiel" }, wa_id: "4915112345678" }],
        messages: [{ from: "4915112345678", id: "wamid.A1", timestamp: "1765280000", type: "text", text: { body: "Die Heizung ist kalt." } }],
      }),
    );
    assert.equal(meldungen.length, 0);
    assert.deepEqual(eingaenge, [
      {
        telefonId: "1234567890",
        von: "4915112345678",
        name: "Anna Beispiel",
        id: "wamid.A1",
        zeit: new Date(1765280000 * 1000).toISOString(),
        typ: "text",
        text: "Die Heizung ist kalt.",
        medium: null,
      },
    ]);
  });

  test("Foto mit Bildunterschrift: Text und Medium", () => {
    const { eingaenge } = leseNutzlast(
      nutzlast({
        messages: [{ from: "491", id: "wamid.B", timestamp: "1", type: "image", image: { id: "MEDIA1", mime_type: "image/jpeg", caption: "Wasserfleck im Bad" } }],
      }),
    );
    assert.equal(eingaenge[0].text, "[Foto] Wasserfleck im Bad");
    assert.deepEqual(eingaenge[0].medium, { id: "MEDIA1", mime: "image/jpeg", dateiname: null });
    assert.equal(eingaenge[0].name, null);
  });

  test("Dokument, Sprachnachricht, Standort, Knopf, Auswahl, Kontakt, Unbekanntes", () => {
    assert.deepEqual(textFuer({ type: "document", document: { id: "D", filename: "Zaehler.pdf", mime_type: "application/pdf" } }), {
      text: "[Dokument] Zaehler.pdf",
      medium: { id: "D", mime: "application/pdf", dateiname: "Zaehler.pdf" },
    });
    assert.equal(textFuer({ type: "audio", audio: { id: "A", mime_type: "audio/ogg; codecs=opus" } })?.text, "[Sprachnachricht]");
    assert.equal(textFuer({ type: "location", location: { latitude: 50.58, longitude: 8.67, name: "Westanlage 9" } })?.text, "[Standort] Westanlage 9");
    assert.equal(textFuer({ type: "button", button: { text: "Ja, passt" } })?.text, "Ja, passt");
    assert.equal(textFuer({ type: "interactive", interactive: { type: "list_reply", list_reply: { id: "1", title: "Dienstag" } } })?.text, "Dienstag");
    assert.equal(textFuer({ type: "contacts", contacts: [] })?.text, "[Kontakt geteilt]");
    assert.match(textFuer({ type: "unsupported" })?.text ?? "", /bitte in WhatsApp ansehen/);
  });

  test("Reaktionen sind keine Nachricht, die einen Vorgang braucht", () => {
    const { eingaenge } = leseNutzlast(
      nutzlast({ messages: [{ from: "491", id: "wamid.R", timestamp: "1", type: "reaction", reaction: { message_id: "wamid.X", emoji: "👍" } }] }),
    );
    assert.equal(eingaenge.length, 0);
  });

  test("Meldungen zu gesendeten Nachrichten, mit Fehlertext", () => {
    const { eingaenge, meldungen } = leseNutzlast(
      nutzlast({
        statuses: [
          { id: "wamid.S1", status: "delivered", timestamp: "1765280000", recipient_id: "491" },
          {
            id: "wamid.S2",
            status: "failed",
            timestamp: "1765280001",
            errors: [{ code: 131047, title: "Re-engagement message", error_data: { details: "More than 24 hours have passed" } }],
          },
        ],
      }),
    );
    assert.equal(eingaenge.length, 0);
    assert.deepEqual(meldungen.map((m) => [m.id, m.status, m.fehler]), [
      ["wamid.S1", "delivered", null],
      ["wamid.S2", "failed", "Re-engagement message: More than 24 hours have passed"],
    ]);
  });

  test("anderes Feld, Unvollständiges und Unsinn fallen still weg", () => {
    assert.deepEqual(leseNutzlast(nutzlast({ messages: [{ from: "1", id: "x", type: "text", text: { body: "a" } }] }, "account_update")), {
      eingaenge: [],
      meldungen: [],
    });
    assert.equal(leseNutzlast(nutzlast({ messages: [{ id: "ohne-absender", type: "text", text: { body: "a" } }] })).eingaenge.length, 0);
    assert.equal(leseNutzlast(nutzlast({ messages: [{ from: "1", type: "text", text: { body: "ohne id" } }] })).eingaenge.length, 0);
    for (const unsinn of [null, 42, "text", [], { entry: "kein feld" }, { entry: [{ changes: [null] }] }]) {
      assert.deepEqual(leseNutzlast(unsinn), { eingaenge: [], meldungen: [] });
    }
  });
});

describe("Kleinigkeiten", () => {
  test("e164", () => {
    assert.equal(e164("4915112345678"), "+4915112345678");
    assert.equal(e164("+49 151 1234-5678"), "+4915112345678");
    assert.equal(e164(""), "");
  });

  test("24-Stunden-Fenster", () => {
    const jetzt = new Date("2026-12-09T20:00:00Z");
    assert.equal(fensterOffen(null, jetzt), false);
    assert.equal(fensterOffen(new Date("2026-12-08T20:01:00Z"), jetzt), true);
    assert.equal(fensterOffen(new Date("2026-12-08T20:00:00Z"), jetzt), false);
    assert.equal(fensterOffen(new Date("kein datum"), jetzt), false);
  });

  test("Meldungen von Meta in den Worten der Verwaltung", () => {
    assert.equal(zustellungAus("sent"), "gesendet");
    assert.equal(zustellungAus("delivered"), "zugestellt");
    assert.equal(zustellungAus("read"), "gelesen");
    assert.equal(zustellungAus("failed"), "fehlgeschlagen");
    assert.equal(zustellungAus("deleted"), null);
  });

  test("Vorgangsnummer aus dem vorbefüllten wa.me-Text", () => {
    // Genau der Text, den waLink() in lib/nachfassen.ts vorbefüllt.
    assert.equal(vorgangsReferenz("Hallo, ich melde mich zum Zimmer in der Westanlage 9. Vorgang V-0042"), "V-0042");
    assert.equal(vorgangsReferenz("vorgang v-12345 bitte"), "V-12345");
    assert.equal(vorgangsReferenz("V-0042"), null);
    assert.equal(vorgangsReferenz("Vorgang V-42"), null);
    assert.equal(vorgangsReferenz(""), null);
  });

  test("Endung nach MIME-Typ", () => {
    assert.equal(endungFuerMime("image/jpeg"), ".jpg");
    assert.equal(endungFuerMime("audio/ogg; codecs=opus"), ".ogg");
    assert.equal(endungFuerMime(null), ".bin");
  });

  test("Einstellungen: ohne Schlüssel oder Telefonnummer-ID kein Versand", () => {
    assert.equal(konfig({}), null);
    assert.equal(konfig({ WHATSAPP_TOKEN: "t" }), null);
    assert.deepEqual(konfig({ WHATSAPP_TOKEN: " t ", WHATSAPP_TELEFON_ID: " 1 " }), { token: "t", telefonId: "1", version: VORGABE_VERSION });
    assert.equal(konfig({ WHATSAPP_TOKEN: "t", WHATSAPP_TELEFON_ID: "1", WHATSAPP_API_VERSION: "v26.0" })?.version, "v26.0");
  });

  test("Zugangsschlüssel, App-Geheimnis und Prüfwort sind geheim", () => {
    const art = (k: string) => EINSTELLUNGEN.find((e) => e.schluessel === k)?.art;
    assert.equal(art("WHATSAPP_TOKEN"), "geheim");
    assert.equal(art("WHATSAPP_APP_GEHEIMNIS"), "geheim");
    assert.equal(art("WHATSAPP_PRUEFWORT"), "geheim");
    assert.equal(art("WHATSAPP_TELEFON_ID"), "text");
  });
});

describe("Senden", () => {
  function holer(antwort: { status: number; body: unknown }) {
    const aufrufe: Array<{ url: string; init?: RequestInit }> = [];
    const holen: Holer = async (url, init) => {
      aufrufe.push({ url, init });
      return new Response(JSON.stringify(antwort.body), { status: antwort.status });
    };
    return { holen, aufrufe };
  }

  test("schickt Text an die Graph API und gibt die Kennung von Meta zurück", async () => {
    const { holen, aufrufe } = holer({ status: 200, body: { messaging_product: "whatsapp", messages: [{ id: "wamid.OUT1" }] } });
    const r = await sendeText("+49 151 1234 5678", "  Hallo Anna, wir kümmern uns.  ", K, holen);
    assert.deepEqual(r, { ok: true, id: "wamid.OUT1" });
    assert.equal(aufrufe.length, 1);
    assert.equal(aufrufe[0].url, "https://graph.facebook.com/v25.0/1234567890/messages");
    assert.equal(aufrufe[0].init?.method, "POST");
    assert.equal((aufrufe[0].init?.headers as Record<string, string>).Authorization, "Bearer TOKEN");
    assert.deepEqual(JSON.parse(String(aufrufe[0].init?.body)), {
      messaging_product: "whatsapp",
      recipient_type: "individual",
      to: "4915112345678",
      type: "text",
      text: { preview_url: false, body: "Hallo Anna, wir kümmern uns." },
    });
  });

  test("Fehler von Meta kommt als Satz zurück, nicht als Ausnahme", async () => {
    const { holen } = holer({ status: 400, body: { error: { message: "Re-engagement message", code: 131047 } } });
    assert.deepEqual(await sendeText("491", "Hallo", K, holen), { ok: false, fehler: "WhatsApp 400: Re-engagement message" });
  });

  test("Netz weg: ok=false mit Grund", async () => {
    const r = await sendeText("491", "Hallo", K, async () => {
      throw new Error("ECONNRESET");
    });
    assert.equal(r.ok, false);
    assert.match(r.ok ? "" : r.fehler, /nicht erreichbar: ECONNRESET/);
  });

  test("leer, zu lang oder ohne Nummer: gar nicht erst gesendet", async () => {
    const { holen, aufrufe } = holer({ status: 200, body: {} });
    assert.equal((await sendeText("491", "   ", K, holen)).ok, false);
    assert.equal((await sendeText("491", "x".repeat(4097), K, holen)).ok, false);
    assert.equal((await sendeText("keine nummer", "Hallo", K, holen)).ok, false);
    assert.equal(aufrufe.length, 0);
  });

  test("Antwort ohne Nachrichtenkennung gilt nicht als gesendet", async () => {
    const { holen } = holer({ status: 200, body: { messages: [] } });
    assert.equal((await sendeText("491", "Hallo", K, holen)).ok, false);
  });
});

describe("Agent im Chat", () => {
  const lage: PromptLage = {
    kategorie: "mieter",
    referenz: "V-2026-0042",
    betreff: "WhatsApp von Anna",
    absender: "Anna",
    eingang: "seit gestern",
  };

  test("WhatsApp-Prompt: Chat-Ton, ohne Vorgangsnummer, mit Gruß", () => {
    const s = baueSystemprompt({ ...lage, kanal: "whatsapp" });
    assert.match(s, /WhatsApp-Antwort/);
    assert.match(s, /Viele Grüße, STIG Immobilien/);
    assert.match(s, /Verlauf/);
    assert.doesNotMatch(s, /V-2026-0042/);
    // Die Leitplanken stehen auch hier.
    assert.match(s, /Keine Zusagen zu Preisen, Terminen/);
  });

  test("Mail-Prompt bleibt, wie er war", () => {
    const s = baueSystemprompt(lage);
    assert.match(s, /Antwortmail/);
    assert.match(s, /V-2026-0042/);
  });

  test("Mit Verlauf sieht das Modell das ganze Gespräch, nicht nur die letzte Zeile", () => {
    const t = baueNutzertext({ ...lage, kanal: "whatsapp", verlauf: "[09.12. 14:03] Anna: Hallo\n[09.12. 14:04] Anna: die Heizung ist kalt" });
    assert.match(t, /Bisheriger Verlauf, älteste Nachricht zuerst:\n\[09\.12\. 14:03\] Anna: Hallo/);
    assert.match(t, /Neueste Nachricht:\nseit gestern/);
    assert.doesNotMatch(baueNutzertext(lage), /Verlauf/);
    assert.match(baueNutzertext(lage), /^Kategorie: mieter[\s\S]*\nNachricht:\nseit gestern/);
  });

  test("Verlauf: Berliner Zeit, Verwaltung als Absender eigener Nachrichten, Leerraum zusammengezogen", () => {
    const v = formatiereVerlauf([
      { richtung: "ein", wer: "Anna", text: "Hallo,\n\n  die Heizung   ist kalt", zeit: "2026-12-09T13:03:00Z" },
      { richtung: "aus", wer: "STIG Immobilien", text: "Danke, wir melden uns.", zeit: new Date("2026-12-09T13:10:00Z") },
      { richtung: "ein", wer: null, text: "x".repeat(1500), zeit: "2026-12-09T13:11:00Z" },
    ]).split("\n");
    assert.equal(v[0], "[09.12. 14:03] Anna: Hallo, die Heizung ist kalt");
    assert.equal(v[1], "[09.12. 14:10] Verwaltung: Danke, wir melden uns.");
    assert.equal(v[2], `[09.12. 14:11] Absender: ${"x".repeat(1000)}`);
  });

  test("Kurze Chat-Antwort ist gültig, als Mail wäre sie zu kurz", async () => {
    const kurz = "Danke dir! Viele Grüße, STIG Immobilien"; // 39 Zeichen
    assert.ok(kurz.length >= MINDESTLAENGE_WHATSAPP && kurz.length < 40);
    const holen = async () => ({ ok: true, status: 200, json: async () => ({ content: [{ type: "text", text: kurz }] }) });
    const chat = await erzeugeModellText({ ...lage, kanal: "whatsapp" }, { schluessel: "x", modell: "m", holen });
    assert.deepEqual(chat, { ok: true, text: kurz, modell: "m" });
    const mail = await erzeugeModellText(lage, { schluessel: "x", modell: "m", holen });
    assert.equal(mail.ok, false);
  });
});

describe("Zusagen im Quelltext", () => {
  const route = ohneKommentare(lies("../app/api/whatsapp/webhook/route.ts"));
  const post = route.slice(route.indexOf("export async function POST"));

  test("Die Signatur wird geprüft, bevor irgendetwas gelesen wird", () => {
    const signatur = post.indexOf("signaturGueltig(");
    assert.ok(signatur > 0);
    for (const spaeter of ["JSON.parse(", "leseNutzlast(", "verarbeiteWhatsapp", "setzeZustellung", "whatsappMandant("]) {
      assert.ok(post.indexOf(spaeter) > signatur, `${spaeter} steht vor der Signaturprüfung`);
    }
    assert.match(post, /status: 401/);
  });

  test("Der Webhook ist ohne Sitzung erreichbar -- und nur er", () => {
    const proxy = ohneKommentare(lies("../proxy.ts"));
    const offen = proxy.slice(proxy.indexOf("const OFFEN"), proxy.indexOf("];", proxy.indexOf("const OFFEN")));
    assert.match(offen, /"\/api\/whatsapp\/webhook"/);
    assert.doesNotMatch(offen, /"\/api\/whatsapp"\s*,|"\/api\/whatsapp\/"\s*,/);
  });

  test("Der Sofort-Entwurf sendet nichts", () => {
    const importe = nurImporte(lies("../lib/whatsapp-agent.ts"));
    assert.doesNotMatch(importe, /versand|letterxpress|"\.\/whatsapp"/);
    const quelle = ohneKommentare(lies("../lib/whatsapp-agent.ts"));
    assert.doesNotMatch(quelle, /sendeEntwurf|sendeText|sendeWhatsappEntwurf/);
  });

  test("Der Webhook sendet nichts", () => {
    assert.doesNotMatch(route, /sendeEntwurf|sendeText|sendeWhatsappEntwurf/);
  });

  test("Versand nur über sendeEntwurf, also nach der Freigabe", () => {
    const versand = ohneKommentare(lies("../lib/versand.ts"));
    assert.match(versand, /if \(n\.kanal === "whatsapp"\) \{\s*const \{ sendeWhatsappEntwurf \} = await import\("\.\/whatsapp"\);\s*return sendeWhatsappEntwurf\(n\);/);
    const whatsapp = ohneKommentare(lies("../lib/whatsapp.ts"));
    // Vor dem Senden: eingerichtet, Nummer da, keine Anhänge, Fenster offen.
    const senden = whatsapp.slice(whatsapp.indexOf("export async function sendeWhatsappEntwurf"));
    const reihenfolge = ["NICHT_EINGERICHTET", "keine WhatsApp-Nummer", "anhaengeZu(", "fensterOffen(", "sendeText("].map((s) => senden.indexOf(s));
    assert.ok(reihenfolge.every((i) => i > 0), JSON.stringify(reihenfolge));
    assert.deepEqual([...reihenfolge].sort((a, b) => a - b), reihenfolge);
  });

  test("Der Agent schreibt Folgeentwürfe im WhatsApp-Gespräch", () => {
    const agent = ohneKommentare(lies("../lib/agent.ts"));
    assert.match(agent, /n\.kanal <> 'whatsapp' OR a\.angelegt_am > n\.angelegt_am/);
    assert.match(agent, /f\.kategorie === "interessent" && f\.kanal !== "whatsapp"/);
  });

  test("Migration 048: Zustellung nur mit den vier Meldungen", () => {
    const sql = lies("../../db/048_whatsapp.sql");
    assert.match(sql, /zustellung\s+text\s+CHECK \(zustellung IN \('gesendet','zugestellt','gelesen','fehlgeschlagen'\)\)/);
    assert.match(sql, /an_telefon\s+text/);
  });
});

describe("Warten, bis das Gegenüber fertig geschrieben hat", () => {
  test("zweite Nachricht im selben Vorgang verschiebt den Lauf, statt einen zweiten zu planen", async () => {
    const fehler = console.error;
    const gemeldet: string[] = [];
    console.error = (m: string) => gemeldet.push(String(m));
    try {
      // Eine unplausible Mandantenkennung: Der Lauf scheitert sofort und
      // ohne Datenbank. Geprüft wird nur das Planen.
      planeWhatsappEntwurf("kein-mandant", "v1", 20);
      planeWhatsappEntwurf("kein-mandant", "v1", 20);
      planeWhatsappEntwurf("kein-mandant", "v2", 20);
      assert.equal(wartendeEntwuerfe(), 2);
      await new Promise((r) => setTimeout(r, 80));
      assert.equal(wartendeEntwuerfe(), 0);
      assert.equal(gemeldet.length, 2);
      assert.ok(gemeldet.every((m) => /Unplausible Mandanten-Kennung/.test(m)));
    } finally {
      console.error = fehler;
    }
  });
});
