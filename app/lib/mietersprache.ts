import { cookies, headers } from "next/headers";
import { SPRACH_KEKS, type Sprache } from "./mietertexte";

/** Gewählte Sprache, sonst die des Browsers: Deutsch oder Englisch. */
export async function mieterSprache(): Promise<Sprache> {
  const k = (await cookies()).get(SPRACH_KEKS)?.value;
  if (k === "de" || k === "en") return k;
  const a = ((await headers()).get("accept-language") ?? "de").trim().toLowerCase();
  return a === "" || a.startsWith("de") ? "de" : "en";
}
