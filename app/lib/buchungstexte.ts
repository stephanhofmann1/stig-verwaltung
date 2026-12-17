import type { Sprache } from "./mietertexte";

/**
 * Texte der Zimmerbuchung für Interessenten, Deutsch und Englisch, per Du.
 * Läuft auch im Browser: keine Serverteile importieren.
 */
const de = {
  hallo: "Hallo",
  zimmerFuerDich: "Dein Zimmer wartet auf dich",
  reserviertBis: "Für dich reserviert bis",
  einzug: "Einzug",
  mieteMonat: "Miete im Monat",
  davon: "kalt, dazu Nebenkosten pauschal",
  allesDrin: "Heizung, Strom, Wasser, Internet und Reinigung der Gemeinschaftsräume sind drin. Keine Nebenkostenabrechnung.",
  kaution: "Kaution",
  raten: "in drei Raten",
  laufzeit: "Laufzeit",
  unbefristet: "unbefristet",
  mindestens: "mindestens",
  monate: "Monate, danach 3 Monate Kündigungsfrist",
  ohneMindest: "3 Monate Kündigungsfrist",
  ersteZahlung: "Vor dem Einzug zahlst du",
  miete: "Miete",
  anteilig: "anteilig",
  rate1: "Erste Rate der Kaution",
  zusammen: "Zusammen",
  s1: "Deine Angaben",
  s1Text: "Die brauchen wir für den Mietvertrag. Einen Ausweis bitte nicht schicken, du zeigst ihn uns nur einmal.",
  name: "Vor- und Nachname wie im Ausweis",
  geburtsdatum: "Geburtsdatum",
  geburtsort: "Geburtsort",
  strasse: "Straße und Hausnummer",
  ort: "PLZ, Ort, Land",
  telefon: "Handynummer",
  weiter: "Weiter zum Vertrag",
  moment: "Einen Moment …",
  aendern: "Angaben ändern",
  s2: "Vertrag lesen",
  s2Text: "Der Vertrag ist auf Deutsch. Am Ende steht die Widerrufsbelehrung.",
  oeffnen: "Mietvertrag öffnen (PDF)",
  s3: "Unterschreiben",
  s3Text: "Mit dem Finger oder der Maus ins Feld.",
  s3Feld: "Feld für deine Unterschrift",
  nochmal: "Noch einmal",
  tippen: "Lieber Namen einsetzen",
  gelesen: "Ich habe den Mietvertrag und die Widerrufsbelehrung gelesen und bin einverstanden.",
  frueher: "Ich möchte schon vor Ablauf der 14-tägigen Widerrufsfrist einziehen. Widerrufe ich danach noch, zahle ich die Miete für die Tage bis zum Widerruf.",
  unterschreiben: "Zahlungspflichtig mieten und unterschreiben",
  nachher: "Den unterschriebenen Vertrag bekommst du sofort per E-Mail.",
  datenschutz: "Deine Angaben verwenden wir nur für diesen Mietvertrag (Art. 6 Abs. 1 b DSGVO). Verantwortlich ist STIG Immobilien eGbR, Am Henninger Turm 10, 60599 Frankfurt am Main. Unterschreibst du nicht, löschen wir sie nach spätestens sechs Monaten. Auskunft und Löschung: verwaltung@stig-immobilien.de. Beschwerden nimmt der Hessische Datenschutzbeauftragte an.",
  f_daten: "Bitte prüfe die markierten Felder.",
  f_name: "Vor- und Nachname in lateinischen Buchstaben, wie im Reisepass.",
  f_geburtsdatum: "Bitte prüfe das Datum. Für den Vertrag musst du bei Einzug volljährig sein.",
  f_geburtsort: "Bitte den Geburtsort angeben.",
  f_strasse: "Bitte Straße und Hausnummer angeben.",
  f_ort: "Bitte Postleitzahl und Ort angeben.",
  f_telefon: "Bitte mit Vorwahl, zum Beispiel +49 151 …",
  f_unterschrift: "Bitte unterschreib im Feld.",
  f_haken: "Bitte setz noch den Haken.",
  f_abgelaufen: "Die Reservierung ist abgelaufen. Schreib uns kurz, dann schauen wir, ob das Zimmer noch frei ist.",
  f_geaendert: "Deine Angaben haben sich geändert. Bitte lade die Seite neu und lies den Vertrag noch einmal.",
  f_belegt: "Das Zimmer ist gerade nicht mehr frei. Schreib uns bitte kurz.",
  f_nicht: "Das hat nicht geklappt. Bitte versuch es noch einmal.",

  geschafft: "Unterschrieben. Willkommen in der Westanlage 9!",
  jetztZahlen: "Jetzt noch überweisen",
  zahlenBis: "Bitte bis",
  zahlenText: "Am Verwendungszweck erkennen wir deine Zahlung automatisch. Du bekommst eine E-Mail, sobald alles da ist.",
  zahlenFreiwillig: "Die Kautionsrate ist erst zum Einzug fällig. Überweist du sie gleich mit, ist dein Zugang am Einzugstag sofort offen.",
  empfaenger: "Empfänger",
  zweck: "Verwendungszweck",
  betrag: "Betrag",
  kopieren: "Kopieren",
  kopiert: "Kopiert",
  qr: "Mit der Banking-App scannen",
  vertragLaden: "Unterschriebener Vertrag (PDF)",
  bezahlt: "Alles da, dein Zimmer ist sicher",
  bezahltText: "Miete und Kautionsrate sind eingegangen. Dein Mieterbereich öffnet am",
  bezahltText2: "An dem Tag bekommst du eine E-Mail. Dort findest du alles für die ersten Tage.",
  eingezogen: "Dein Mieterbereich ist offen",
  eingezogenText: "Melde dich mit dieser E-Mail-Adresse an:",
  zumBereich: "Zum Mieterbereich",
  abgelaufen: "Die Reservierung ist abgelaufen",
  abgelaufenText: "Möchtest du das Zimmer noch? Antworte einfach auf unsere E-Mail oder schreib Stephan auf WhatsApp: +49 151 50722648.",
  storniert: "Diese Buchung wurde aufgehoben",
  storniertText: "Fragen? Schreib Stephan auf WhatsApp: +49 151 50722648.",
  ungueltig: "Dieser Link gilt nicht",
  ungueltigText: "Bitte nimm den Link aus der neuesten E-Mail von uns.",

  widerrufen: "Vertrag widerrufen",
  widerrufText: "Du kannst den Vertrag ohne Grund widerrufen bis",
  widerrufFrage: "Damit widerrufst du den Mietvertrag für",
  widerrufName: "Name",
  widerrufMail: "Bestätigung an",
  widerrufJa: "Widerruf bestätigen",
  abbrechen: "Abbrechen",
  widerrufenFertig: "Dein Widerruf ist angekommen",
  widerrufenText: "Die Bestätigung ist per E-Mail unterwegs. Was du gezahlt hast, überweisen wir innerhalb von 14 Tagen zurück.",

  wlTitel: "Du stehst auf der Warteliste",
  wlText: "Wird ein passendes Zimmer frei, schreiben wir dir. Nach sechs Monaten löschen wir deinen Eintrag von selbst.",
  wlLoeschen: "Eintrag löschen",
  wlFrage: "Wirklich von der Warteliste nehmen?",
  wlJa: "Ja, löschen",
  wlWeg: "Dein Eintrag ist gelöscht",
  wlWegText: "Hier ist nichts (mehr) gespeichert. Du kannst dich auf der Website jederzeit neu eintragen.",
  ab: "Ab",
  sofort: "sofort",
  bis: "bis",
};

const en: typeof de = {
  hallo: "Hello",
  zimmerFuerDich: "Your room is waiting for you",
  reserviertBis: "Reserved for you until",
  einzug: "Move-in",
  mieteMonat: "Rent per month",
  davon: "base rent plus flat-rate utilities",
  allesDrin: "Heating, electricity, water, internet and cleaning of the shared rooms are included. No annual utility bill.",
  kaution: "Deposit",
  raten: "in three instalments",
  laufzeit: "Term",
  unbefristet: "open-ended",
  mindestens: "at least",
  monate: "months, then 3 months' notice",
  ohneMindest: "3 months' notice",
  ersteZahlung: "Before moving in you pay",
  miete: "Rent",
  anteilig: "pro rata",
  rate1: "First deposit instalment",
  zusammen: "Total",
  s1: "Your details",
  s1Text: "We need them for the contract. Please do not send your ID, you only show it to us once.",
  name: "First and last name as in your passport",
  geburtsdatum: "Date of birth",
  geburtsort: "Place of birth",
  strasse: "Street and house number",
  ort: "Postcode, city, country",
  telefon: "Mobile number",
  weiter: "Continue to the contract",
  moment: "One moment …",
  aendern: "Change details",
  s2: "Read the contract",
  s2Text: "The contract is in German. The key points are listed above. The last page explains your right to withdraw within 14 days.",
  oeffnen: "Open rental contract (PDF)",
  s3: "Sign",
  s3Text: "Use your finger or the mouse.",
  s3Feld: "Field for your signature",
  nochmal: "Start over",
  tippen: "Insert my name instead",
  gelesen: "I have read the rental contract and the withdrawal notice and I agree.",
  frueher: "I want to move in before the 14-day withdrawal period ends. If I withdraw after that, I pay the rent for the days until my withdrawal.",
  unterschreiben: "Rent with obligation to pay and sign",
  nachher: "You will receive the signed contract by email right away.",
  datenschutz: "We use your details only for this rental contract (Art. 6(1)(b) GDPR). Controller: STIG Immobilien eGbR, Am Henninger Turm 10, 60599 Frankfurt am Main. If you do not sign, we delete them after six months at the latest. Access and deletion: verwaltung@stig-immobilien.de. You can lodge a complaint with the data protection authority of Hesse.",
  f_daten: "Please check the marked fields.",
  f_name: "First and last name in Latin letters, as in your passport.",
  f_geburtsdatum: "Please check the date. You must be 18 or older when you move in.",
  f_geburtsort: "Please enter your place of birth.",
  f_strasse: "Please enter street and house number.",
  f_ort: "Please enter postcode and city.",
  f_telefon: "Please include the country code, for example +49 151 …",
  f_unterschrift: "Please sign in the field.",
  f_haken: "Please tick the box.",
  f_abgelaufen: "The reservation has expired. Send us a short message and we will check whether the room is still free.",
  f_geaendert: "Your details have changed. Please reload the page and read the contract again.",
  f_belegt: "The room is no longer available right now. Please send us a short message.",
  f_nicht: "That did not work. Please try again.",

  geschafft: "Signed. Welcome to Westanlage 9!",
  jetztZahlen: "Now the bank transfer",
  zahlenBis: "Please pay by",
  zahlenText: "We recognise your payment by the reference. You will get an email as soon as everything has arrived.",
  zahlenFreiwillig: "The deposit instalment is only due when you move in. If you transfer it now, your access will be open right away on move-in day.",
  empfaenger: "Recipient",
  zweck: "Reference",
  betrag: "Amount",
  kopieren: "Copy",
  kopiert: "Copied",
  qr: "Scan with your banking app",
  vertragLaden: "Signed contract (PDF)",
  bezahlt: "All done, the room is yours",
  bezahltText: "We have received your rent and deposit instalment. Your tenant area opens on",
  bezahltText2: "You will get an email that day. It has everything you need for the first days.",
  eingezogen: "Your tenant area is open",
  eingezogenText: "Log in with this email address:",
  zumBereich: "Go to the tenant area",
  abgelaufen: "The reservation has expired",
  abgelaufenText: "Still interested? Just reply to our email or message Stephan on WhatsApp: +49 151 50722648.",
  storniert: "This booking was cancelled",
  storniertText: "Questions? Message Stephan on WhatsApp: +49 151 50722648.",
  ungueltig: "This link is not valid",
  ungueltigText: "Please use the link from our latest email.",

  widerrufen: "Withdraw from contract",
  widerrufText: "You can withdraw from the contract without giving a reason until",
  widerrufFrage: "You are withdrawing from the rental contract for",
  widerrufName: "Name",
  widerrufMail: "Confirmation to",
  widerrufJa: "Confirm withdrawal",
  abbrechen: "Cancel",
  widerrufenFertig: "We have received your withdrawal",
  widerrufenText: "The confirmation is on its way by email. We will refund what you have paid within 14 days.",

  wlTitel: "You are on the waiting list",
  wlText: "We will write to you when a suitable room becomes available. We delete your entry automatically after six months.",
  wlLoeschen: "Delete my entry",
  wlFrage: "Remove you from the waiting list?",
  wlJa: "Yes, delete",
  wlWeg: "Your entry has been deleted",
  wlWegText: "Nothing is stored here (any more). You can sign up again on the website at any time.",
  ab: "From",
  sofort: "now",
  bis: "up to",
};

export type Buchungstexte = typeof de;
export const BUCHUNG: Record<Sprache, Buchungstexte> = { de, en };

export const geld = (n: number | string, s: Sprache = "de") =>
  new Intl.NumberFormat(s === "en" ? "en-IE" : "de-DE", { style: "currency", currency: "EUR" }).format(Number(n));

export const langerTag = (iso: string, s: Sprache = "de") =>
  new Date(iso.slice(0, 10) + "T12:00:00Z").toLocaleDateString(s === "en" ? "en-GB" : "de-DE", {
    day: "numeric", month: "long", year: "numeric", timeZone: "UTC",
  });

export const zeitpunktIn = (iso: string, s: Sprache = "de") =>
  new Date(iso).toLocaleString(s === "en" ? "en-GB" : "de-DE", {
    weekday: "long", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Berlin",
  }) + (s === "de" ? " Uhr" : "");

// --- E-Mails ---------------------------------------------------------------

export interface MailDaten {
  vorname: string;
  zimmer: string;
  wg: string | null;
  haus: string;
  link: string;
  beginn: string;
}
type Mail = { betreff: string; text: string };
const fuss = (s: Sprache) =>
  s === "en"
    ? ["", "Questions? Just reply to this email.", "", "Best", "Stephan Hofmann", "STIG Immobilien eGbR"]
    : ["", "Fragen? Antworte einfach auf diese E-Mail.", "", "Viele Grüße", "Stephan Hofmann", "STIG Immobilien eGbR"];
const ort = (d: MailDaten) => `${d.haus}, ${d.zimmer}${d.wg ? ` (${d.wg})` : ""}`;

export function mailAngebot(d: MailDaten & { frist: string; miete: number }, s: Sprache): Mail {
  return s === "en"
    ? {
        betreff: `Your room at ${d.haus}: ${d.zimmer}`,
        text: [
          `Hello ${d.vorname},`, "",
          `good news: ${ort(d)} is yours if you want it. Move-in on ${langerTag(d.beginn, s)}, ${geld(d.miete, s)} a month, everything included.`, "",
          "Here you can read the contract and sign it on your phone:", d.link, "",
          `The room is reserved for you until ${zeitpunktIn(d.frist, s)}. The link is personal, so please do not forward it.`,
          ...fuss(s),
        ].join("\n"),
      }
    : {
        betreff: `Dein Zimmer in der ${d.haus}: ${d.zimmer}`,
        text: [
          `Hallo ${d.vorname},`, "",
          `gute Nachricht: ${ort(d)} ist deins, wenn du möchtest. Einzug am ${langerTag(d.beginn, s)}, ${geld(d.miete, s)} im Monat, alles inklusive.`, "",
          "Hier kannst du den Vertrag lesen und gleich am Handy unterschreiben:", d.link, "",
          `Das Zimmer ist bis ${zeitpunktIn(d.frist, s)} für dich reserviert. Der Link ist persönlich, bitte nicht weitergeben.`,
          ...fuss(s),
        ].join("\n"),
      };
}

export interface ZahlDaten {
  summe: number;
  miete: number;
  rate: number;
  bis: string;
  empfaenger: string;
  iban: string;
  zweck: string;
}
const zahlBlock = (z: ZahlDaten, s: Sprache) =>
  s === "en"
    ? [
        `${geld(z.summe, s)} by ${langerTag(z.bis, s)}`,
        `(${geld(z.miete, s)} rent and ${geld(z.rate, s)} first deposit instalment)`,
        `Recipient: ${z.empfaenger}`, `IBAN: ${z.iban}`, `Reference: ${z.zweck}`,
      ]
    : [
        `${geld(z.summe, s)} bis ${langerTag(z.bis, s)}`,
        `(${geld(z.miete, s)} Miete und ${geld(z.rate, s)} erste Kautionsrate)`,
        `Empfänger: ${z.empfaenger}`, `IBAN: ${z.iban}`, `Verwendungszweck: ${z.zweck}`,
      ];

export function mailUnterschrieben(d: MailDaten, z: ZahlDaten, widerrufBis: string, s: Sprache): Mail {
  return s === "en"
    ? {
        betreff: `Signed: your rental contract for ${d.zimmer}`,
        text: [
          `Hello ${d.vorname},`, "",
          "welcome to Westanlage 9! Your signed rental contract is attached.", "",
          "Now please transfer:", ...zahlBlock(z, s), "",
          "The deposit instalment is only due when you move in. If you transfer it now, your access will be open right away on move-in day. Please copy the reference exactly, that is how we recognise your payment.", "",
          "All details, the payment QR code and the contract:", d.link, "",
          `You can withdraw from the contract until ${langerTag(widerrufBis, s)}, also via this link.`,
          ...fuss(s),
        ].join("\n"),
      }
    : {
        betreff: `Unterschrieben: dein Mietvertrag für ${d.zimmer}`,
        text: [
          `Hallo ${d.vorname},`, "",
          "willkommen in der Westanlage 9! Dein unterschriebener Mietvertrag hängt an dieser E-Mail.", "",
          "Bitte überweise jetzt:", ...zahlBlock(z, s), "",
          "Die Kautionsrate ist erst zum Einzug fällig. Überweist du sie gleich mit, ist dein Zugang am Einzugstag sofort offen. Bitte übernimm den Verwendungszweck genau so, daran erkennen wir deine Zahlung.", "",
          "Alle Angaben, den QR-Code fürs Banking und den Vertrag findest du hier:", d.link, "",
          `Widerrufen kannst du den Vertrag bis ${langerTag(widerrufBis, s)}, auch über diesen Link.`,
          ...fuss(s),
        ].join("\n"),
      };
}

export function mailErinnerung(d: MailDaten, z: ZahlDaten, offen: number, s: Sprache): Mail {
  const teil = offen < z.summe - 0.005;
  return s === "en"
    ? {
        betreff: `Your payment for ${d.zimmer}`,
        text: [
          `Hello ${d.vorname},`, "",
          `you move in on ${langerTag(d.beginn, s)}. ${teil ? `Part of your payment has arrived, ${geld(offen, s)} is still open.` : "We have not received your payment yet."} Bank transfers can take a day or two, so if you have already paid, just ignore this email.`, "",
          ...zahlBlock(z, s), "", "Details:", d.link, ...fuss(s),
        ].join("\n"),
      }
    : {
        betreff: `Deine Zahlung für ${d.zimmer}`,
        text: [
          `Hallo ${d.vorname},`, "",
          `am ${langerTag(d.beginn, s)} ziehst du ein. ${teil ? `Ein Teil ist schon da, es fehlen noch ${geld(offen, s)}.` : "Deine Zahlung ist bei uns noch nicht angekommen."} Überweisungen brauchen manchmal ein, zwei Tage. Hast du schon gezahlt, ignoriere diese E-Mail einfach.`, "",
          ...zahlBlock(z, s), "", "Alle Angaben:", d.link, ...fuss(s),
        ].join("\n"),
      };
}

export function mailBezahlt(d: MailDaten, s: Sprache): Mail {
  return s === "en"
    ? {
        betreff: `All paid: ${d.zimmer} is yours`,
        text: [
          `Hello ${d.vorname},`, "",
          `your payment has arrived. Your tenant area opens on ${langerTag(d.beginn, s)}. We will email you that day.`, "",
          "Please have your ID ready when you move in. We only look at it and do not make a copy.",
          ...fuss(s),
        ].join("\n"),
      }
    : {
        betreff: `Alles bezahlt: ${d.zimmer} ist deins`,
        text: [
          `Hallo ${d.vorname},`, "",
          `deine Zahlung ist da. Dein Mieterbereich öffnet am ${langerTag(d.beginn, s)}. An dem Tag bekommst du noch eine E-Mail.`, "",
          "Halte beim Einzug bitte deinen Ausweis bereit. Wir schauen ihn nur an und machen keine Kopie.",
          ...fuss(s),
        ].join("\n"),
      };
}

export function mailEinzug(d: MailDaten & { anmelden: string; email: string }, s: Sprache): Mail {
  return s === "en"
    ? {
        betreff: "Welcome home: your tenant area is open",
        text: [
          `Hello ${d.vorname},`, "",
          `today is the day. Your tenant area for ${ort(d)} is open:`, d.anmelden, "",
          `Log in with ${d.email}. You will get a link by email, no password needed. There you will find everything about the house, your contract and the landlord confirmation for registering your address (within two weeks).`,
          ...fuss(s),
        ].join("\n"),
      }
    : {
        betreff: "Willkommen zu Hause: dein Mieterbereich ist offen",
        text: [
          `Hallo ${d.vorname},`, "",
          `heute geht es los. Dein Mieterbereich für ${ort(d)} ist offen:`, d.anmelden, "",
          `Melde dich mit ${d.email} an. Du bekommst einen Link per E-Mail, ein Passwort brauchst du nicht. Dort findest du alles rund ums Haus, deinen Vertrag und die Wohnungsgeberbestätigung für die Anmeldung beim Bürgerbüro (innerhalb von zwei Wochen).`,
          ...fuss(s),
        ].join("\n"),
      };
}

export function mailWiderruf(d: MailDaten & { name: string; am: string }, s: Sprache): Mail {
  return s === "en"
    ? {
        betreff: "Confirmation: your withdrawal has been received",
        text: [
          `Hello ${d.vorname},`, "",
          "we confirm receipt of your withdrawal:", "",
          `"I hereby withdraw from the contract for the rental of ${ort(d)}."`,
          `Declared by: ${d.name}`, `Received: ${d.am}`, "",
          "We will refund what you have paid within 14 days to the account it came from.",
          ...fuss(s),
        ].join("\n"),
      }
    : {
        betreff: "Bestätigung: dein Widerruf ist eingegangen",
        text: [
          `Hallo ${d.vorname},`, "",
          "wir bestätigen den Eingang deines Widerrufs:", "",
          `„Hiermit widerrufe ich den Vertrag über die Anmietung von ${ort(d)}.“`,
          `Erklärt von: ${d.name}`, `Eingegangen: ${d.am}`, "",
          "Was du gezahlt hast, überweisen wir innerhalb von 14 Tagen auf das Konto zurück, von dem es kam.",
          ...fuss(s),
        ].join("\n"),
      };
}

export function mailWarteliste(d: { vorname: string; link: string; haus: string }, s: Sprache): Mail {
  return s === "en"
    ? {
        betreff: `You are on the waiting list for ${d.haus}`,
        text: [
          `Hello ${d.vorname},`, "",
          "you are on our waiting list. We will write to you when a suitable room becomes available.", "",
          "View or delete your entry:", d.link, "",
          "Was this not you? Then delete the entry with one click on that page.", ...fuss(s),
        ].join("\n"),
      }
    : {
        betreff: `Du stehst auf der Warteliste der ${d.haus}`,
        text: [
          `Hallo ${d.vorname},`, "",
          "du stehst auf unserer Warteliste. Wird ein passendes Zimmer frei, schreiben wir dir.", "",
          "Eintrag ansehen oder löschen:", d.link, "",
          "Das warst du nicht? Dann lösch den Eintrag dort mit einem Klick.", ...fuss(s),
        ].join("\n"),
      };
}

export function mailZimmerFrei(
  d: { vorname: string; zimmer: string; wg: string | null; haus: string; miete: number | null; ab: string; seite: string },
  s: Sprache,
): Mail {
  return s === "en"
    ? {
        betreff: `A room is available at ${d.haus}`,
        text: [
          `Hello ${d.vorname},`, "",
          `you are on our waiting list, and now ${d.zimmer}${d.wg ? ` (${d.wg})` : ""} is available: ${d.ab}${d.miete ? `, ${geld(d.miete, s)} a month, everything included` : ""}.`, "",
          "Interested? Just reply to this email. First come, first served.", "",
          "Photos and details:", d.seite, "", "Best", "Stephan Hofmann", "STIG Immobilien eGbR",
        ].join("\n"),
      }
    : {
        betreff: `In der ${d.haus} wird ein Zimmer frei`,
        text: [
          `Hallo ${d.vorname},`, "",
          `du stehst auf unserer Warteliste, und jetzt ist ${d.zimmer}${d.wg ? ` (${d.wg})` : ""} zu haben: ${d.ab}${d.miete ? `, ${geld(d.miete, s)} im Monat, alles inklusive` : ""}.`, "",
          "Interesse? Antworte einfach auf diese E-Mail. Wer zuerst schreibt, ist zuerst dran.", "",
          "Fotos und Details:", d.seite, "", "Viele Grüße", "Stephan Hofmann", "STIG Immobilien eGbR",
        ].join("\n"),
      };
}
