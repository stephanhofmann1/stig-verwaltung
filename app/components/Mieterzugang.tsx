"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import qrcode from "qrcode-generator";
import { einladungstext, waNummer, type Sprache } from "@/lib/mietertexte";
import type { ZugangStand } from "@/lib/mieterzugang";

/**
 * Zugang eines Mieters: einladen, sperren, Zahlungsstand zeigen.
 *
 * Der Link wird hier nur erzeugt, verschickt wird er von Hand: WhatsApp mit
 * fertigem Text, kopieren oder als Brief mit QR-Code. Er steht nur direkt
 * nach dem Erzeugen da -- gespeichert ist allein sein Hash.
 */
const tag = (iso: string) => new Date(iso).toLocaleDateString("de-DE");
const escape = (s: string) =>
  s.replace(/[&<>"]/g, (z) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[z]!);

export function Mieterzugang({ stand: z, absender }: { stand: ZugangStand; absender: string }) {
  const router = useRouter();
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState("");
  const [einladung, setEinladung] = useState<{ link: string; tage: number } | null>(null);
  const [sprache, setSprache] = useState<Sprache>("de");
  // WG-Zimmer werden hier geduzt, ganze Wohnungen nicht. Umschaltbar.
  const [anrede, setAnrede] = useState<"du" | "sie">(/^Zimmer/.test(z.einheit) ? "du" : "sie");
  const [kopiert, setKopiert] = useState("");
  const [frage, setFrage] = useState(false);
  // Sofort umschalten; bei einem Fehler springt der Haken zurück.
  const [zeigen, setZeigen] = useState(z.sieht_zahlungen);

  async function sende(aktion: string, mehr: object = {}) {
    setLaeuft(true);
    setFehler("");
    setFrage(false);
    const r = await fetch("/api/mieterzugang", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ mietverhaeltnis_id: z.id, aktion, ...mehr }),
    }).catch(() => null);
    const d = (await r?.json().catch(() => null)) as { link?: string; tage?: number; fehler?: string } | null;
    setLaeuft(false);
    if (!r?.ok) {
      setFehler(d?.fehler ?? "Nicht gespeichert. Bitte noch einmal versuchen.");
      if (aktion === "zahlungen") setZeigen(z.sieht_zahlungen);
      return;
    }
    if (aktion === "zahlungen") return router.refresh();
    setEinladung(d?.link ? { link: d.link, tage: d.tage ?? 14 } : null);
    setKopiert("");
    router.refresh();
  }

  const text = einladung
    ? einladungstext(
        { mieter: z.mieter, rufname: z.rufname, einheit: z.einheit, objekt: z.objekt, ...einladung },
        sprache,
        anrede,
      )
    : "";
  const nummer = waNummer(z.telefon);

  async function kopiere(was: string, name: string) {
    try {
      await navigator.clipboard.writeText(was);
      setKopiert(name);
    } catch {
      setFehler("Kopieren ging nicht. Bitte den Text markieren und von Hand kopieren.");
    }
  }

  function drucke() {
    if (!einladung) return;
    const qr = qrcode(0, "M");
    qr.addData(einladung.link);
    qr.make();
    const kurz = einladung.link.replace(/^https:\/\//, "");
    const teil = (s: Sprache) =>
      einladungstext(
        { mieter: z.mieter, rufname: z.rufname, einheit: z.einheit, objekt: z.objekt, link: kurz, tage: einladung.tage },
        s,
        anrede,
      )
        .split("\n\n")
        .map((a) => (a === kurz ? "" : `<p>${escape(a)}</p>`))
        .join("");
    const f = window.open("", "_blank");
    if (!f) {
      setFehler("Der Browser hat das Fenster blockiert. Bitte Pop-ups für diese Seite erlauben.");
      return;
    }
    f.document.write(`<!doctype html><html lang="de"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width"><title>Einladung ${escape(z.mieter)}</title><style>
@page{size:A4;margin:22mm 25mm}body{font:11.5pt/1.5 -apple-system,Helvetica,Arial,sans-serif;color:#111;max-width:160mm;margin:0 auto;padding:12px}
.kopf{font-size:10pt;margin-bottom:12mm}.code{display:flex;gap:10mm;align-items:center;margin:8mm 0;padding:6mm 0;border:solid #bbb;border-width:1px 0}
.code svg{width:38mm;height:38mm;flex:none}.code b{font-size:13pt;overflow-wrap:anywhere}.en{color:#444;font-size:10.5pt}
</style></head><body><p class="kopf"><b>${escape(absender)}</b><br>${escape(z.objekt)}, ${escape(z.einheit)}<br>${escape(z.mieter)}</p>
${teil("de")}<div class="code">${qr.createSvgTag({ scalable: true, margin: 0 })}<div>Mit der Kamera scannen oder eintippen:<br><b>${escape(kurz)}</b></div></div>
<div class="en">${teil("en")}</div></body></html>`);
    f.document.close();
    f.focus();
    setTimeout(() => f.print(), 300);
  }

  return (
    <div className="mieterzugang">
      <div className="unterzeile">
        {z.gesperrt ? (
          <span className="marker" data-art="fehl">gesperrt</span>
        ) : z.logins?.length ? (
          <span className="marker" data-art="gut">angemeldet</span>
        ) : z.eingeladen_bis ? (
          <span className="marker" data-art="info">eingeladen bis {tag(z.eingeladen_bis)}</span>
        ) : (
          <span className="marker">noch nicht eingeladen</span>
        )}
        {z.logins?.map((e) => <span key={e}>{e}</span>)}
        {z.zuletzt && <span>zuletzt angemeldet {tag(z.zuletzt)}</span>}
      </div>

      <div className="knopfreihe">
        {z.gesperrt ? (
          <button type="button" disabled={laeuft} onClick={() => sende("entsperren")}>
            Sperre aufheben
          </button>
        ) : (
          <>
            <button
              type="button"
              data-art={z.logins?.length || einladung ? "still" : undefined}
              disabled={laeuft}
              onClick={() => sende("einladen")}
            >
              {z.logins?.length ? "Weitere Person einladen" : z.eingeladen_bis ? "Neuen Link erzeugen" : "Einladungslink erzeugen"}
            </button>
            {(z.logins?.length || z.eingeladen_bis || z.zuletzt) &&
              (frage ? (
                <>
                  <button type="button" data-art="gefahr" disabled={laeuft} onClick={() => sende("sperren")}>
                    Ja, Zugang sperren
                  </button>
                  <button type="button" data-art="still" onClick={() => setFrage(false)}>Nein</button>
                </>
              ) : (
                <button type="button" data-art="still" disabled={laeuft} onClick={() => setFrage(true)}>
                  Sperren
                </button>
              ))}
          </>
        )}
      </div>
      {z.gesperrt && (
        <p className="hinweis">
          Beim Aufheben werden die selbst eingetragenen Adressen entfernt. Danach den Mieter neu einladen.
        </p>
      )}

      {einladung && (
        <div className="einladung-fertig">
          <p>
            <strong>Link für {z.mieter}.</strong> Er gilt einmal und {einladung.tage} Tage. Bitte nur im
            Einzelchat verschicken, nicht in einer Gruppe. Er steht nur jetzt hier.
          </p>
          <div className="knopfreihe">
            <select aria-label="Sprache" value={sprache} onChange={(e) => setSprache(e.target.value as Sprache)}>
              <option value="de">Deutsch</option>
              <option value="en">Englisch</option>
            </select>
            {sprache === "de" && (
              <select aria-label="Anrede" value={anrede} onChange={(e) => setAnrede(e.target.value as "du" | "sie")}>
                <option value="du">Du</option>
                <option value="sie">Sie</option>
              </select>
            )}
          </div>
          <textarea readOnly rows={9} value={text} aria-label="Nachricht" onFocus={(e) => e.target.select()} />
          <div className="knopfreihe">
            <a
              className="knopf"
              href={`https://wa.me/${nummer ?? ""}?text=${encodeURIComponent(text)}`}
              target="_blank"
              rel="noreferrer"
            >
              {nummer ? "In WhatsApp öffnen" : "WhatsApp, Kontakt wählen"}
            </a>
            <button type="button" data-art="still" onClick={() => kopiere(text, "text")}>
              {kopiert === "text" ? "Kopiert" : "Text kopieren"}
            </button>
            <button type="button" data-art="still" onClick={() => kopiere(einladung.link, "link")}>
              {kopiert === "link" ? "Kopiert" : "Nur Link kopieren"}
            </button>
            <button type="button" data-art="still" onClick={drucke}>Brief drucken</button>
          </div>
        </div>
      )}

      <label className="haken">
        <input
          type="checkbox"
          checked={zeigen}
          disabled={laeuft}
          onChange={(e) => {
            setZeigen(e.target.checked);
            sende("zahlungen", { zeigen: e.target.checked });
          }}
        />
        Zahlungsstand zeigen
        {z.offene_monate > 0 && (
          <span className="marker" data-art={zeigen ? "warn" : undefined}>
            {z.offene_monate === 1 ? "1 Monat erscheint" : `${z.offene_monate} Monate erscheinen`} als offen
          </span>
        )}
      </label>
      {fehler && <p className="rueckmeldung" data-art="fehler" role="alert">{fehler}</p>}
    </div>
  );
}
