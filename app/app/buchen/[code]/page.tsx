import type { Metadata } from "next";
import qrcode from "qrcode-generator";
import { mitMandant } from "@/lib/mandant";
import { brauchtFruehenBeginn, buchung, darfWiderrufen, findeBuchung, zahldaten } from "@/lib/zimmerbuchung";
import { erstzahlung, widerrufBis, zahlbarBis } from "@/lib/buchungsregeln";
import { BUCHUNG, geld, langerTag, zeitpunktIn } from "@/lib/buchungstexte";
import { heuteIso } from "@/lib/formate";
import { SPRACH_KEKS, type Sprache } from "@/lib/mietertexte";
import { cookies } from "next/headers";
import { Buchungsablauf } from "@/components/Buchungsablauf";
import { Zahlangaben } from "@/components/Zahlangaben";
import { Widerruf } from "@/components/Widerruf";
import { MieterSprachwahl } from "@/components/MieterSprachwahl";

export const dynamic = "force-dynamic";
// Ohne Namen: Der Titel erscheint in der Linkvorschau.
export const metadata: Metadata = {
  title: "Dein Zimmer in der Westanlage 9",
  description: "Persönlicher Link zur Buchung",
  referrer: "no-referrer",
  robots: { index: false },
};

export default async function Buchen({ params }: { params: Promise<{ code: string }> }) {
  const { code } = await params;
  const z = await findeBuchung(code);
  const b = z ? await mitMandant(z.mandant, () => buchung(z.id)) : null;
  const gewaehlt = (await cookies()).get(SPRACH_KEKS)?.value;
  const s: Sprache = gewaehlt === "de" || gewaehlt === "en" ? gewaehlt : (b?.sprache ?? "de");
  const t = BUCHUNG[s];

  const huelle = (inhalt: React.ReactNode) => (
    <div className="mieterseite buchung" lang={s}>
      {inhalt}
      <MieterSprachwahl sprache={s} />
    </div>
  );
  const satz = (titel: string, text: string) => huelle(<><h1>{titel}</h1><p>{text}</p></>);

  if (!b) return satz(t.ungueltig, t.ungueltigText);
  if (b.status === "storniert") return satz(t.storniert, t.storniertText);
  if (b.status === "widerrufen") return satz(t.widerrufenFertig, t.widerrufenText);
  if (b.status === "abgelaufen" || (b.status === "angeboten" && b.frist_vorbei)) return satz(t.abgelaufen, t.abgelaufenText);

  const name = (b.voller_name ?? b.name).trim().split(/\s+/)[0];
  const ort = `${b.haus}, ${b.zimmer}${b.wg ? ` (${b.wg})` : ""}`;
  const soll = erstzahlung(b);
  const miete = Number(b.kaltmiete) + Number(b.nebenkosten);

  const eckdaten = (
    <dl className="buchung-daten">
      <dt>{t.einzug}</dt>
      <dd>{langerTag(b.beginn, s)}</dd>
      <dt>{t.mieteMonat}</dt>
      <dd>
        <strong>{geld(miete, s)}</strong>
        <span>{geld(b.kaltmiete, s)} {t.davon} {geld(b.nebenkosten, s)}</span>
      </dd>
      <dt>{t.kaution}</dt>
      <dd>{geld(b.kaution, s)} {t.raten}</dd>
      <dt>{t.laufzeit}</dt>
      <dd>{t.unbefristet}, {b.verzicht_monate ? `${t.mindestens} ${b.verzicht_monate} ${t.monate}` : t.ohneMindest}</dd>
    </dl>
  );
  const widerruf = darfWiderrufen(b) && (
    <Widerruf
      code={code} sprache={s} ort={ort} name={b.voller_name!} email={b.email}
      bis={langerTag(widerrufBis(heuteIso(new Date(b.unterschrieben_am!))), s)}
    />
  );
  const vertrag = (
    <p><a className="verweis" href={`/buchen/${code}/vertrag`} target="_blank" rel="noreferrer">{t.vertragLaden}</a></p>
  );

  if (b.status === "angeboten") {
    const [strasse, ...rest] = (b.anschrift ?? "").split(", ");
    return huelle(
      <>
        <h1>{t.hallo} {name}</h1>
        <p className="buchung-ort">{t.zimmerFuerDich}: {ort}</p>
        <p className="hinweis">{t.reserviertBis} {zeitpunktIn(b.frist, s)}</p>
        {eckdaten}
        <p className="hinweis">{t.allesDrin}</p>
        <h2>{t.ersteZahlung}</h2>
        <dl className="buchung-daten">
          <dt>{t.miete}{soll.anteilig ? `, ${t.anteilig}` : ""}</dt><dd>{geld(soll.miete, s)}</dd>
          <dt>{t.rate1}</dt><dd>{geld(soll.rate, s)}</dd>
          <dt>{t.zusammen}</dt><dd><strong>{geld(soll.summe, s)}</strong><span>{t.bis} {langerTag(zahlbarBis(b.beginn, heuteIso()), s)}</span></dd>
        </dl>
        <Buchungsablauf
          code={code} sprache={s} stand={b.daten_am} frueher={brauchtFruehenBeginn(b)}
          vorgabe={{
            name: b.voller_name ?? b.name, geburtsdatum: b.geburtsdatum ?? "", geburtsort: b.geburtsort ?? "",
            strasse, ort: rest.join(", "), telefon: b.telefon ?? "",
          }}
        />
        <p className="hinweis buchung-klein">{t.datenschutz}</p>
      </>,
    );
  }

  if (b.status === "unterschrieben") {
    const d = zahldaten(b, b.zahlbar_bis!);
    const qr = qrcode(0, "M");
    qr.addData(d.qr);
    qr.make();
    return huelle(
      <>
        <h1>{t.geschafft}</h1>
        <p className="buchung-ort">{ort}, {langerTag(b.beginn, s)}</p>
        <h2>{t.jetztZahlen}</h2>
        <p>{t.zahlenBis} {langerTag(b.zahlbar_bis!, s)}: <strong>{geld(d.summe, s)}</strong> ({t.miete} {geld(d.miete, s)}, {t.rate1} {geld(d.rate, s)})</p>
        <Zahlangaben
          sprache={s} empfaenger={d.empfaenger} iban={d.iban} betrag={geld(d.summe, s)} zweck={d.zweck}
          qr={qr.createSvgTag({ scalable: true, margin: 2 })}
        />
        <p>{t.zahlenText}</p>
        <p className="hinweis">{t.zahlenFreiwillig}</p>
        {vertrag}
        {widerruf}
      </>,
    );
  }

  return huelle(
    <>
      <h1>{b.status === "bezahlt" ? t.bezahlt : t.eingezogen}</h1>
      <p className="buchung-ort">{ort}</p>
      {b.status === "bezahlt" ? (
        <p>{t.bezahltText} <strong>{langerTag(b.beginn, s)}</strong>. {t.bezahltText2}</p>
      ) : (
        <>
          <p>{t.eingezogenText} <strong>{b.email}</strong></p>
          <p><a className="knopf" href="/mieter/anmelden">{t.zumBereich}</a></p>
        </>
      )}
      {vertrag}
      {widerruf}
    </>,
  );
}
