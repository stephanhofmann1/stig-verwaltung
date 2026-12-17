/**
 * Alle Texte des Mieterbereichs, Deutsch und Englisch.
 *
 * Viele Mieter sprechen kein Deutsch. Die Sprache kommt aus dem Cookie
 * mieter_sprache, sonst aus dem Browser (mieterSprache in lib/mietersprache.ts).
 * Kein Import von Serverteilen: Diese Datei läuft auch im Browser.
 */
export type Sprache = "de" | "en";
export const SPRACH_KEKS = "mieter_sprache";

const de = {
  titel: "Mieterbereich",
  hallo: "Hallo",
  seit: "Seit",
  anschrift: "Anschrift",
  miete: "Miete",
  inklusive: "alles inklusive",
  zusammen: "Zusammen",
  faelligBis: "Fällig bis zum dritten Werktag des Monats.",
  mietverhaeltnis: "Ihr Mietverhältnis",
  zahlungen: "Ihre Mietzahlungen",
  st_bezahlt: "eingegangen",
  st_teilweise: "teilweise eingegangen",
  st_offen: "noch nicht eingegangen",
  st_nicht_faellig: "noch nicht fällig",
  st_nicht_abgeglichen: "noch nicht abgeglichen",
  am: "am",
  von: "von",
  abgleichErklaerung: "„Noch nicht abgeglichen“ heißt, dass uns für diesen Monat noch keine Kontoauszüge vorliegen — nicht, dass etwas offen ist.",
  unterlagen: "Ihre Unterlagen",
  keineUnterlagen: "Hier ist noch nichts hinterlegt. Brauchen Sie ein Dokument, schreiben Sie uns oben kurz.",
  vertrag: "Mietvertrag",
  wgb: "Wohnungsgeberbestätigung",
  wgbWozu: "Die Wohnungsgeberbestätigung brauchen Sie für die Anmeldung beim Einwohnermeldeamt.",
  oeffnen: "öffnen",
  haus: "Rund ums Haus",
  melden: "Etwas melden",
  meldungen: "Ihre Meldungen",
  nichtsOffen: "Noch nichts gemeldet.",
  m_erledigt: "erledigt",
  m_wartet: "Antwort unterwegs",
  m_offen: "offen",
  worum: "Worum geht es?",
  worumBeispiel: "z. B. Heizung wird nicht warm",
  beschreibung: "Beschreibung",
  senden: "Melden",
  sendet: "Wird gesendet …",
  angekommen: "Angekommen. Wir melden uns.",
  nichtGeklappt: "Das hat nicht geklappt. Bitte versuchen Sie es noch einmal.",
  anmelden: "Mieterbereich",
  anmeldenText: "Kein Passwort nötig. Sie bekommen einen Link an die E-Mail-Adresse, mit der Sie sich angemeldet haben.",
  linkAlt: "Der Link war abgelaufen oder schon benutzt. Fordern Sie einfach einen neuen an.",
  umgezogen: "Der Mieterbereich der Westanlage 9 ist umgezogen und jetzt hier. Kein Passwort nötig: Sie bekommen einen Link an Ihre E-Mail-Adresse.",
  ersteMal: "Zum ersten Mal hier? Dann brauchen Sie Ihren persönlichen Einladungslink von der Hausverwaltung.",
  email: "E-Mail-Adresse",
  linkAnfordern: "Link anfordern",
  moment: "Einen Moment …",
  linkUnterwegs: "Ist diese Adresse bei uns hinterlegt, kommt der Link gleich per E-Mail. Er gilt eine Stunde. Bitte sehen Sie auch im Spam-Ordner nach.",
  weiter: "Jetzt öffnen",
  weiterText: "Ein Klick noch, dann sind Sie in Ihrem Mieterbereich.",
  einladungText: "Das ist Ihr persönlicher Zugang. Tragen Sie Ihre E-Mail-Adresse ein. Wir schicken Ihnen einen Link zur Bestätigung.",
  einladungSpaeter: "Ihr Zugang öffnet am",
  einladungSpaeterText: "Öffnen Sie den Link an diesem Tag noch einmal.",
  einladungAlt: "Diese Einladung gilt nicht mehr",
  einladungAltText: "Sie ist abgelaufen oder wurde schon benutzt. Haben Sie sich schon angemeldet, brauchen Sie sie nicht mehr. Sonst bitten Sie die Hausverwaltung um einen neuen Link.",
  zurAnmeldung: "Zur Anmeldung",
  nichtSie: "Das sind nicht Sie? Dann schließen Sie die Seite und geben Sie der Hausverwaltung kurz Bescheid.",
  linkSchicken: "Link schicken",
  postfach: "Schauen Sie in Ihr Postfach",
  postfachText: "Der Bestätigungslink ist unterwegs an",
  postfachSpam: "Bitte sehen Sie auch im Spam-Ordner nach, dort landet sie manchmal. Absender ist die Hausverwaltung.",
  andereAdresse: "Adresse ändern",
  f_email: "Bitte prüfen Sie die E-Mail-Adresse.",
  f_ungueltig: "Diese Einladung gilt nicht mehr. Bitten Sie die Hausverwaltung um einen neuen Link.",
  f_zu_oft: "Zu viele Versuche. Bitte warten Sie eine Stunde.",
  f_vergeben: "Diese Adresse gehört schon zu einer anderen Wohnung. Bitte nehmen Sie eine andere.",
  f_versand: "Die E-Mail ließ sich nicht verschicken. Bitte versuchen Sie es noch einmal.",
};

const en: typeof de = {
  titel: "Tenant area",
  hallo: "Hello",
  seit: "Since",
  anschrift: "Address",
  miete: "Rent",
  inklusive: "all inclusive",
  zusammen: "Total",
  faelligBis: "Due by the third working day of the month.",
  mietverhaeltnis: "Your tenancy",
  zahlungen: "Your rent payments",
  st_bezahlt: "received",
  st_teilweise: "partly received",
  st_offen: "not received yet",
  st_nicht_faellig: "not due yet",
  st_nicht_abgeglichen: "not checked yet",
  am: "on",
  von: "of",
  abgleichErklaerung: "“Not checked yet” means we have no bank statements for that month yet. It does not mean that anything is outstanding.",
  unterlagen: "Your documents",
  keineUnterlagen: "Nothing here yet. If you need a document, send us a short message above.",
  vertrag: "Rental contract (German)",
  wgb: "Landlord confirmation (Wohnungsgeberbestätigung)",
  wgbWozu: "You need the landlord confirmation to register your address at the city office (Bürgerbüro).",
  oeffnen: "open",
  haus: "About the house",
  melden: "Report something",
  meldungen: "Your reports",
  nichtsOffen: "Nothing reported yet.",
  m_erledigt: "done",
  m_wartet: "reply on its way",
  m_offen: "open",
  worum: "What is it about?",
  worumBeispiel: "e.g. heating stays cold",
  beschreibung: "Description",
  senden: "Send",
  sendet: "Sending …",
  angekommen: "Received. We will get back to you.",
  nichtGeklappt: "That did not work. Please try again.",
  anmelden: "Tenant area",
  anmeldenText: "No password needed. We send a link to the email address you signed up with.",
  linkAlt: "The link had expired or was already used. Just request a new one.",
  umgezogen: "The Westanlage 9 tenant area has moved here. No password needed: you will get a link to your email address.",
  ersteMal: "First time here? You need your personal invitation link from the property manager.",
  email: "Email address",
  linkAnfordern: "Send me a link",
  moment: "One moment …",
  linkUnterwegs: "If we have this address on file, the link will arrive by email shortly. It is valid for one hour. Please check your spam folder too.",
  weiter: "Open now",
  weiterText: "One more click and you are in your tenant area.",
  einladungText: "This is your personal access. Enter your email address and we will send you a link to confirm it.",
  einladungSpaeter: "Your access opens on",
  einladungSpaeterText: "Please open the link again on that day.",
  einladungAlt: "This invitation is no longer valid",
  einladungAltText: "It has expired or was already used. If you have signed up before, you do not need it any more. Otherwise ask the property manager for a new link.",
  zurAnmeldung: "Go to login",
  nichtSie: "Not you? Then close this page and let the property manager know.",
  linkSchicken: "Send link",
  postfach: "Check your inbox",
  postfachText: "The confirmation link is on its way to",
  postfachSpam: "Please check your spam folder too, it sometimes ends up there. The sender is the property manager.",
  andereAdresse: "Change address",
  f_email: "Please check the email address.",
  f_ungueltig: "This invitation is no longer valid. Please ask the property manager for a new link.",
  f_zu_oft: "Too many attempts. Please wait an hour.",
  f_vergeben: "This address already belongs to another flat. Please use a different one.",
  f_versand: "We could not send the email. Please try again.",
};

export type Texte = typeof de;
export const TEXTE: Record<Sprache, Texte> = { de, en };

/** Posten der Miete, wie lib/mieter.ts sie nennt. */
export const POSTEN_EN: Record<string, string> = {
  Kaltmiete: "Basic rent",
  Nebenkosten: "Utilities",
  "Möblierungszuschlag": "Furniture surcharge",
};

export interface Einladungsangaben {
  mieter: string;
  rufname: string | null;
  einheit: string;
  objekt: string;
  link: string;
  tage: number;
}

/** Der fertige Text für WhatsApp. "du" für WG-Zimmer, sonst "sie". */
export function einladungstext(a: Einladungsangaben, sprache: Sprache, anrede: "du" | "sie"): string {
  const vor = a.rufname || a.mieter.split(/\s+/)[0];
  const ort = `${a.objekt}, ${a.einheit}`;
  if (sprache === "en") {
    return `Hi ${anrede === "du" ? vor : a.mieter}, this is your personal access to the tenant area for ${ort}:

${a.link}

You will find your documents and infos about the house there, and you can report damage. Open the link, enter your email address and confirm it.

The link works for ${a.tage} days and is only for you, so please do not share it.`;
  }
  return anrede === "du"
    ? `Hallo ${vor}, hier ist dein persönlicher Zugang zum Mieterbereich für ${ort}:

${a.link}

Dort findest du deine Unterlagen und Infos zum Haus und kannst Schäden melden. Öffne den Link, trag deine E-Mail-Adresse ein und bestätige sie.

Der Link gilt ${a.tage} Tage und ist nur für dich, bitte gib ihn nicht weiter.`
    : `Guten Tag ${a.mieter}, hier ist Ihr persönlicher Zugang zum Mieterbereich für ${ort}:

${a.link}

Dort finden Sie Ihre Unterlagen und Infos zum Haus und können Schäden melden. Öffnen Sie den Link, tragen Sie Ihre E-Mail-Adresse ein und bestätigen Sie sie.

Der Link gilt ${a.tage} Tage und ist nur für Sie, bitte geben Sie ihn nicht weiter.`;
}

/** Nummer für wa.me: nur Ziffern, mit Landesvorwahl. null, wenn unklar. */
export function waNummer(roh: string | null): string | null {
  if (!roh) return null;
  let n = roh.replace(/\(0\)/g, "").replace(/[^\d+]/g, "");
  if (n.startsWith("+")) n = n.slice(1);
  else if (n.startsWith("00")) n = n.slice(2);
  else if (n.startsWith("0")) n = "49" + n.slice(1);
  else return null;
  return /^\d{9,15}$/.test(n) ? n : null;
}
