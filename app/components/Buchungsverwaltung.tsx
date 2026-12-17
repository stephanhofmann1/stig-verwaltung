"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import type { Uebersichtszeile, Wartend, Zimmer } from "@/lib/zimmerbuchung";
import { erstzahlung, plusTage, zahlbarBis } from "@/lib/buchungsregeln";
import { geld, langerTag, zeitpunktIn } from "@/lib/buchungstexte";
import { waNummer } from "@/lib/mietertexte";

const STAND: Record<Uebersichtszeile["status"], [string, string | undefined]> = {
  angeboten: ["wartet auf Unterschrift", "info"],
  unterschrieben: ["unterschrieben, Zahlung offen", "warn"],
  bezahlt: ["bezahlt, Einzug steht bevor", "gut"],
  eingezogen: ["eingezogen", "gut"],
  abgelaufen: ["Frist abgelaufen", undefined],
  storniert: ["aufgehoben", undefined],
  widerrufen: ["widerrufen", "fehl"],
};

interface Formular {
  einheit_id: string; name: string; email: string; telefon: string; sprache: "de" | "en"; beginn: string;
  kaltmiete: string; nebenkosten: string; kaution: string; verzicht_monate: string; besichtigt: "" | "ja" | "nein"; stunden: string;
}
const zimmername = (z: { zimmer: string; wg: string | null }) => `${z.zimmer}${z.wg ? `, ${z.wg}` : ""}`;

export function Buchungsverwaltung({ buchungen, wartende, zimmer, heute, darf }: {
  buchungen: Uebersichtszeile[]; wartende: Wartend[]; zimmer: Zimmer[]; heute: string; darf: boolean;
}) {
  const router = useRouter();
  const [f, setF] = useState<Formular | null>(null);
  const [laeuft, setLaeuft] = useState("");
  const [fehler, setFehler] = useState<{ wo: string; text: string } | null>(null);
  const [fertig, setFertig] = useState<{ text: string; link?: string } | null>(null);
  const [frage, setFrage] = useState("");
  const [melden, setMelden] = useState<{ z: Zimmer; ids: string[] } | null>(null);

  const anbietbar = zimmer.filter((z) => !z.reserviert && !z.mieter);
  const vorschau = zimmer.filter((z) => !z.reserviert && (!z.mieter || z.gekuendigt));

  function oeffne(v: Partial<Formular> = {}, z?: Zimmer) {
    const wahl = z ?? anbietbar[0];
    setF({
      name: "", email: "", telefon: "", sprache: "de", verzicht_monate: "12", besichtigt: "", stunden: "48",
      ...preise(wahl), ...v,
    });
    setFertig(null);
    setFehler(null);
  }
  function preise(z: Zimmer | undefined) {
    const kalt = z?.kalt ? Number(z.kalt) : NaN;
    // Der Monatserste nach dem frühesten Einzug ist der übliche Beginn.
    const ab = z?.frei_ab && z.frei_ab > heute ? z.frei_ab : plusTage(heute, 1);
    const erster = ab.endsWith("-01") ? ab : `${plusTage(ab.slice(0, 8) + "01", 32).slice(0, 8)}01`;
    return {
      einheit_id: z?.id ?? "", beginn: erster, kaltmiete: kalt ? String(kalt) : "",
      nebenkosten: z?.nebenkosten ? String(Number(z.nebenkosten)) : "90", kaution: kalt ? String(2 * kalt) : "",
    };
  }

  const formularOffen = f !== null;
  useEffect(() => {
    if (formularOffen) window.scrollTo(0, 0);
  }, [formularOffen]);

  // Aus der Website-Verwaltung: #name=…&email=…
  useEffect(() => {
    const h = new URLSearchParams(window.location.hash.slice(1));
    if (!h.get("email")) return;
    history.replaceState(null, "", window.location.pathname);
    const gesucht = zimmer.find((z) => z.zimmer === h.get("zimmer") && anbietbar.includes(z));
    // eslint-disable-next-line react-hooks/set-state-in-effect -- die Adresszeile gibt es erst im Browser
    oeffne({ name: h.get("name") ?? "", email: h.get("email") ?? "", telefon: h.get("telefon") ?? "" }, gesucht);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function sende(wo: string, k: object): Promise<Record<string, unknown> | null> {
    setLaeuft(wo);
    setFehler(null);
    setFrage("");
    const r = await fetch("/api/buchungen", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(k),
    }).catch(() => null);
    const d = (await r?.json().catch(() => null)) as Record<string, unknown> | null;
    setLaeuft("");
    if (!r?.ok) {
      setFehler({ wo, text: String(d?.fehler ?? "Nicht gespeichert. Bitte noch einmal versuchen.") });
      return null;
    }
    router.refresh();
    return d ?? {};
  }
  const meldung = (wo: string) =>
    fehler?.wo === wo && <p className="rueckmeldung" data-art="fehler" role="alert">{fehler.text}</p>;

  const feld = (k: keyof Formular, name: string, typ = "text", mehr: object = {}) => (
    <label className="feld">
      {name}
      <input type={typ} required value={f![k]} onChange={(e) => setF({ ...f!, [k]: e.target.value })} {...mehr} />
    </label>
  );

  let rechnung = null;
  if (f && /^\d{4}-\d{2}-\d{2}$/.test(f.beginn) && Number(f.kaltmiete) > 0) {
    const e = erstzahlung({ beginn: f.beginn, kaltmiete: Number(f.kaltmiete), nebenkosten: Number(f.nebenkosten) || 0, kaution: Number(f.kaution) || 0 });
    rechnung = `Vor dem Einzug fällig: ${geld(e.miete)} Miete${e.anteilig ? " (anteilig)" : ""} und ${geld(e.rate)} erste Kautionsrate, zusammen ${geld(e.summe)} bis ${langerTag(zahlbarBis(f.beginn, heute))}.`;
  }

  return (
    <div className="buchungen">
      {fertig && (
        <div className="einladung-fertig" role="status">
          <p>{fertig.text}</p>
          {fertig.link && <Kopieren link={fertig.link} />}
        </div>
      )}

      {darf && !f && (
        <div className="knopfreihe">
          <button type="button" disabled={!anbietbar.length} onClick={() => oeffne()}>Zimmer anbieten</button>
        </div>
      )}
      {f && (
        <form
          className="karte"
          onSubmit={async (e) => {
            e.preventDefault();
            const d = await sende("form", { aktion: "anbieten", ...f, verzicht_monate: Number(f.verzicht_monate), besichtigt: f.besichtigt === "ja", stunden: Number(f.stunden) });
            if (!d) return;
            setFertig({
              text: d.gesendet
                ? `Das Angebot ist per E-Mail an ${f.name} unterwegs. Den Link kannst du zusätzlich per WhatsApp schicken:`
                : `Das Zimmer ist reserviert, aber die E-Mail an ${f.email} ging nicht raus. Bitte schick den Link selbst:`,
              link: String(d.link),
            });
            setF(null);
          }}
        >
          <h2>Zimmer anbieten</h2>
          <div className="feldreihe">
            <label className="feld">
              Zimmer
              <select
                required value={f.einheit_id}
                onChange={(e) => setF({ ...f, ...preise(zimmer.find((z) => z.id === e.target.value)) })}
              >
                {!f.einheit_id && <option value="">Bitte wählen</option>}
                {anbietbar.map((z) => (
                  <option key={z.id} value={z.id}>
                    {zimmername(z)}{z.im_bau ? " (im Bau)" : z.frei_ab && z.frei_ab > heute ? ` (ab ${langerTag(z.frei_ab)})` : ""}
                  </option>
                ))}
              </select>
            </label>
            {feld("beginn", "Einzug", "date", { min: heute })}
          </div>
          <div className="feldreihe">
            {feld("name", "Name")}
            {feld("email", "E-Mail", "email")}
            {feld("telefon", "Handynummer", "tel", { required: false })}
          </div>
          <div className="feldreihe">
            {feld("kaltmiete", "Kaltmiete (€)", "number", { min: 1, step: "0.01" })}
            {feld("nebenkosten", "Nebenkosten pauschal (€)", "number", { min: 0, step: "0.01" })}
            {feld("kaution", "Kaution (€), höchstens 3 Kaltmieten", "number", { min: 0, step: "0.01" })}
          </div>
          <div className="feldreihe">
            <label className="feld">
              Vor Ort besichtigt?
              <select required value={f.besichtigt} onChange={(e) => setF({ ...f, besichtigt: e.target.value as "ja" })}>
                <option value="">Bitte wählen</option>
                <option value="ja">Ja, vor Ort</option>
                <option value="nein">Nein, nur Bilder oder Video</option>
              </select>
            </label>
            <label className="feld">
              Mindestlaufzeit
              <select value={f.verzicht_monate} onChange={(e) => setF({ ...f, verzicht_monate: e.target.value })}>
                <option value="12">12 Monate</option>
                <option value="6">6 Monate</option>
                <option value="0">keine</option>
              </select>
            </label>
            <label className="feld">
              Reserviert für
              <select value={f.stunden} onChange={(e) => setF({ ...f, stunden: e.target.value })}>
                <option value="24">24 Stunden</option>
                <option value="48">48 Stunden</option>
                <option value="72">3 Tage</option>
                <option value="168">7 Tage</option>
              </select>
            </label>
            <label className="feld">
              Sprache der E-Mails
              <select value={f.sprache} onChange={(e) => setF({ ...f, sprache: e.target.value as "de" })}>
                <option value="de">Deutsch</option>
                <option value="en">Englisch</option>
              </select>
            </label>
          </div>
          {rechnung && <p className="hinweis">{rechnung}</p>}
          <p className="hinweis">
            Mit dem Absenden gibst du den Vertrag frei. Unterschreibt die Person in der Frist, ist er geschlossen.
          </p>
          {meldung("form")}
          <div className="knopfreihe">
            <button type="submit" disabled={laeuft === "form"}>{laeuft === "form" ? "Wird geschickt …" : "Freigeben und Link schicken"}</button>
            <button type="button" data-art="still" onClick={() => setF(null)}>Abbrechen</button>
          </div>
        </form>
      )}

      <section className="abschnitt">
        <div className="titelzeile"><h2>Buchungen</h2><span className="zaehler ziffern">{buchungen.length}</span></div>
        {!buchungen.length && <p className="hinweis">Noch keine. Sobald du ein Zimmer anbietest, steht hier der Stand.</p>}
        <div className="zugangsliste">
          {buchungen.map((b) => {
            const [text, art] = STAND[b.status];
            const laufend = ["angeboten", "unterschrieben", "bezahlt"].includes(b.status);
            return (
              <div className="karte" key={b.id}>
                <h3>
                  {b.mietverhaeltnis_id ? <Link href={`/mietverhaeltnis/${b.mietverhaeltnis_id}`}>{b.voller_name ?? b.name}</Link> : b.name}{" "}
                  <span className="hinweis">{zimmername(b)}</span>
                </h3>
                <p><span className="marker" data-art={art}>{text}</span></p>
                <p className="hinweis">
                  Einzug {langerTag(b.beginn)}, {geld(b.miete)}<br />
                  {b.email}{b.telefon ? `, ${b.telefon}` : ""}
                  {b.status === "angeboten" && <><br />Reserviert bis {zeitpunktIn(b.frist)}</>}
                  {b.status === "unterschrieben" && (
                    <><br />{geld(b.eingegangen)} von {geld(b.soll.summe)} da, fällig {langerTag(b.zahlbar_bis!)}<br />Verwendungszweck {b.referenz}</>
                  )}
                  {["unterschrieben", "bezahlt"].includes(b.status) && b.widerruf_bis! >= heute && <><br />Widerruf möglich bis {langerTag(b.widerruf_bis!)}</>}
                  {b.bezahlt_wie && <><br />Zahlung {b.bezahlt_wie}</>}
                </p>
                {b.vermutet.map((v, i) => (
                  <p className="rueckmeldung" data-art="warn" key={i}>
                    Vielleicht diese Zahlung: {geld(v.betrag)} von {v.absender ?? "unbekannt"}, „{v.verwendungszweck ?? ""}“. Die Referenz fehlt.
                  </p>
                ))}
                {darf && ["unterschrieben", "bezahlt", "eingezogen"].includes(b.status) && (
                  <label className="haken">
                    <input type="checkbox" checked={!!b.ausweis_gesehen} disabled={laeuft === b.id}
                      onChange={(e) => sende(b.id, { aktion: "ausweis", id: b.id, ja: e.target.checked })} />
                    Ausweis gesehen{b.ausweis_gesehen ? ` am ${langerTag(b.ausweis_gesehen)}` : ""}
                  </label>
                )}
                {darf && (laufend || b.status === "abgelaufen") && (
                  <div className="knopfreihe">
                    {frage === b.id + "z" ? (
                      <>
                        <button type="button" onClick={() => sende(b.id, { aktion: "bezahlt", id: b.id })}>Ja, {geld(b.soll.summe)} sind da</button>
                        <button type="button" data-art="still" onClick={() => setFrage("")}>Nein</button>
                      </>
                    ) : frage === b.id + "a" ? (
                      <>
                        <button type="button" data-art="gefahr" onClick={() => sende(b.id, { aktion: "aufheben", id: b.id })}>Ja, aufheben</button>
                        <button type="button" data-art="still" onClick={() => setFrage("")}>Nein</button>
                      </>
                    ) : (
                      <>
                        {b.status === "unterschrieben" && <button type="button" disabled={laeuft === b.id} onClick={() => setFrage(b.id + "z")}>Zahlung bestätigen</button>}
                        {["angeboten", "abgelaufen"].includes(b.status) && (
                          <button type="button" data-art="still" disabled={laeuft === b.id}
                            onClick={async () => { if (await sende(b.id, { aktion: "nochmal", id: b.id })) setFertig({ text: `Neue Frist für ${b.name}: 48 Stunden. Die E-Mail ist unterwegs.`, link: b.link }); }}>
                            Noch einmal schicken
                          </button>
                        )}
                        {laufend && <Kopieren link={b.link} nummer={b.telefon} />}
                        {laufend && <button type="button" data-art="still" disabled={laeuft === b.id} onClick={() => setFrage(b.id + "a")}>Aufheben</button>}
                      </>
                    )}
                  </div>
                )}
                {frage === b.id + "a" && b.status !== "angeboten" && (
                  <p className="hinweis">Der Vertrag ist unterschrieben. Heb ihn nur auf, wenn ihr euch einig seid, und halte das schriftlich fest.</p>
                )}
                {meldung(b.id)}
              </div>
            );
          })}
        </div>
      </section>

      <section className="abschnitt">
        <div className="titelzeile"><h2>Frei oder bald frei</h2><span className="zaehler ziffern">{vorschau.length}</span></div>
        <div className="zugangsliste">
          {vorschau.map((z) => (
            <div className="karte" key={z.id}>
              <h3>{z.zimmer} <span className="hinweis">{z.wg}</span></h3>
              <p className="hinweis">
                {z.mieter
                  ? <>{z.mieter} hat gekündigt, der Auszug ist noch nicht eingetragen. <Link href={`/mietverhaeltnis/${z.mieter_mv}`}>Mietende eintragen</Link>, dann kannst du das Zimmer anbieten.</>
                  : z.im_bau ? "Im Bau. Anbieten geht, aber nur mit einem Termin, den du halten kannst."
                  : z.frei_ab && z.frei_ab > heute ? `Frei ab ${langerTag(z.frei_ab)}` : "Frei"}
                {z.kalt && <><br />{geld(Number(z.kalt) + Number(z.nebenkosten ?? 0))} im Monat</>}
              </p>
              {darf && (
                <div className="knopfreihe">
                  {!z.mieter && <button type="button" data-art="still" onClick={() => oeffne({}, z)}>Anbieten</button>}
                  {wartende.length > 0 && (
                    <button type="button" data-art="still" onClick={() => { setMelden({ z, ids: wartende.filter((w) => passt(w, z)).map((w) => w.id) }); setFertig(null); }}>
                      Warteliste anschreiben
                    </button>
                  )}
                </div>
              )}
              {melden?.z.id === z.id && (
                <div className="einladung-fertig">
                  <p>Wer soll eine E-Mail bekommen? Vorausgewählt ist, wer nach Datum und Budget passt.</p>
                  {wartende.map((w) => (
                    <label className="haken" key={w.id}>
                      <input type="checkbox" checked={melden.ids.includes(w.id)}
                        onChange={(e) => setMelden({ z, ids: e.target.checked ? [...melden.ids, w.id] : melden.ids.filter((i) => i !== w.id) })} />
                      {w.name}{w.gemeldet_am ? ` (zuletzt ${langerTag(w.gemeldet_am)})` : ""}
                    </label>
                  ))}
                  <div className="knopfreihe">
                    <button type="button" disabled={!melden.ids.length || laeuft === z.id}
                      onClick={async () => {
                        const d = await sende(z.id, { aktion: "melden", einheit_id: z.id, ids: melden.ids, ab: z.mieter ? "" : z.frei_ab, miete: z.kalt ? String(Number(z.kalt) + Number(z.nebenkosten ?? 0)) : "" });
                        if (d) { setMelden(null); setFertig({ text: `${d.n} E-Mail${d.n === 1 ? "" : "s"} zu ${z.zimmer} verschickt. Antworten landen unter Vorgänge.` }); }
                      }}>
                      {melden.ids.length} E-Mail{melden.ids.length === 1 ? "" : "s"} schicken
                    </button>
                    <button type="button" data-art="still" onClick={() => setMelden(null)}>Abbrechen</button>
                  </div>
                </div>
              )}
              {meldung(z.id)}
            </div>
          ))}
        </div>
      </section>

      <section className="abschnitt" id="warteliste">
        <div className="titelzeile"><h2>Warteliste</h2><span className="zaehler ziffern">{wartende.length}</span></div>
        {!wartende.length && <p className="hinweis">Noch niemand. Das Formular steht auf westanlage9.vercel.app/warteliste.</p>}
        <div className="zugangsliste">
          {wartende.map((w) => (
            <div className="karte" key={w.id}>
              <h3>{w.name}</h3>
              <p className="hinweis">
                {w.wunsch_ab ? `Ab ${langerTag(w.wunsch_ab)}` : "Ab sofort"}{w.max_miete ? `, bis ${geld(w.max_miete)}` : ""}<br />
                {w.email}{w.telefon ? `, ${w.telefon}` : ""}<br />
                Eingetragen {langerTag(w.angelegt_am)}, wird am {langerTag(w.loeschen_am)} gelöscht
              </p>
              {w.nachricht && <p>„{w.nachricht}“</p>}
              {darf && (
                <div className="knopfreihe">
                  {frage === w.id ? (
                    <>
                      <button type="button" data-art="gefahr" onClick={() => sende(w.id, { aktion: "warteliste_loeschen", id: w.id })}>Ja, löschen</button>
                      <button type="button" data-art="still" onClick={() => setFrage("")}>Nein</button>
                    </>
                  ) : (
                    <>
                      <button type="button" data-art="still" disabled={!anbietbar.length} onClick={() => oeffne({ name: w.name, email: w.email, telefon: w.telefon ?? "", sprache: w.sprache })}>Zimmer anbieten</button>
                      <button type="button" data-art="still" onClick={() => setFrage(w.id)}>Löschen</button>
                    </>
                  )}
                </div>
              )}
              {meldung(w.id)}
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

/** Passt das Zimmer nach Budget und Wunschtermin? Ein Monat Spielraum. */
function passt(w: Wartend, z: Zimmer): boolean {
  const miete = Number(z.kalt ?? 0) + Number(z.nebenkosten ?? 0);
  if (w.max_miete && miete > w.max_miete) return false;
  return !(w.wunsch_ab && z.frei_ab && z.frei_ab > plusTage(w.wunsch_ab, 45));
}

function Kopieren({ link, nummer }: { link: string; nummer?: string | null }) {
  const [ok, setOk] = useState(false);
  return (
    <>
      <button type="button" data-art="still" onClick={() => navigator.clipboard?.writeText(link).then(() => setOk(true), () => {})}>
        {ok ? "Kopiert" : "Link kopieren"}
      </button>
      {nummer && (
        <a className="knopf" data-art="still" target="_blank" rel="noreferrer"
          href={`https://wa.me/${waNummer(nummer) ?? ""}?text=${encodeURIComponent(link)}`}>
          WhatsApp
        </a>
      )}
    </>
  );
}
