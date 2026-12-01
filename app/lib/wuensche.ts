import { query, one } from "./db";

/**
 * Wünsche: Weiterentwicklung der Verwaltung aus der Verwaltung heraus.
 *
 * Stephan am 01.12.2026: "Kann man sogar Weiterentwicklungen über eine in
 * der Software enthaltenen KI anstoßen?" -- Ja, so:
 *
 *   1. Wunsch aufschreiben (Seite /wuensche).
 *   2. Einreichen: Das Portal legt bei GitHub eine Aufgabe (Issue) mit dem
 *      Etikett "ki-wunsch" an.
 *   3. Das Etikett startet .github/workflows/ki-wunsch.yml: Claude Code
 *      setzt den Wunsch auf dem Zweig ki-wunsch/<Nummer> um, lässt Typen
 *      und Tests laufen und öffnet einen Pull Request.
 *   4. Der Pull Request durchläuft dieselbe Prüfung wie jede Änderung
 *      (einspielen.yml: Typen, Tests, Programmbau, Migrationen).
 *   5. "Übernehmen" im Portal führt ihn zusammen -- nur wenn die Prüfung
 *      grün ist. Danach spielt der bestehende Weg ein.
 *   6. "Nachbessern" schreibt einen Kommentar in die Aufgabe und startet
 *      die KI auf demselben Zweig noch einmal.
 *
 * WAS DAVOR SCHÜTZT, DASS DAS PORTAL SICH SELBST KAPUTT MACHT
 *
 *   - Nichts geht ohne Klick live. Die KI öffnet nur einen Pull Request.
 *   - Zusammengeführt wird nur bei grüner Prüfung (ladeStand prüft die
 *     Läufe, das Regelwerk auf main verlangt sie ohnehin).
 *   - Migrationen werden nur ergänzt, nie geändert -- steht in der
 *     Anweisung an die KI und wird vom Migrationsläufer erzwungen.
 *   - Zurück geht es über GitHub ("Revert") -- das ist ein Pull Request
 *     wie jeder andere.
 *
 * Die GitHub-Aufrufe gehen über `holen`, damit die Tests ohne Netz laufen.
 */

export type Holer = (url: string, init: RequestInit) => Promise<Response>;

export const ETIKETT = "ki-wunsch";

export function zweigFuer(issue: number): string {
  return `ki-wunsch/${issue}`;
}

export type WunschStatus =
  | "eingereicht"
  | "in_arbeit"
  | "zur_pruefung"
  | "uebernommen"
  | "verworfen"
  | "fehler";

export const STATUS_LABEL: Record<WunschStatus, string> = {
  eingereicht: "Eingereicht",
  in_arbeit: "KI arbeitet",
  zur_pruefung: "Bereit zum Übernehmen",
  uebernommen: "Übernommen",
  verworfen: "Verworfen",
  fehler: "Fehler",
};

/** Was die KI zusätzlich zum Wunsch liest. Steht im Issue, damit es sichtbar ist. */
export function issueText(beschreibung: string, von: string): string {
  return [
    beschreibung.trim(),
    "",
    "---",
    `Eingereicht im Verwaltungsportal von ${von}.`,
    "",
    "Hinweise für die Umsetzung:",
    "- Einfache, klare Sprache in der Oberfläche, Deutsch.",
    "- Bestehende Gestaltung nutzen (app/doku/gestaltung.md).",
    "- Migrationen in db/ nur ergänzen (neue Datei), nie eine bestehende ändern.",
    "- Zu jeder Regel einen Test in app/tests/.",
    "- Keine Mieterdaten und keine Geheimnisse ins Repository.",
  ].join("\n");
}

function repo(): string {
  const r = (process.env.GITHUB_REPO || "stephanhofmann1/stig-verwaltung").trim();
  if (!/^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(r)) throw new Error("GITHUB_REPO hat nicht die Form besitzer/name.");
  return r;
}

export class OhneZugang extends Error {
  constructor() {
    super("Unter Einstellungen ist kein GitHub-Zugang hinterlegt.");
    this.name = "OhneZugang";
  }
}

async function gh<T>(
  pfad: string,
  init: { method?: string; body?: unknown } = {},
  holen: Holer = fetch as unknown as Holer,
): Promise<T> {
  const token = process.env.GITHUB_TOKEN;
  if (!token) throw new OhneZugang();
  const res = await holen(`https://api.github.com/repos/${repo()}${pfad}`, {
    method: init.method ?? "GET",
    headers: {
      authorization: `Bearer ${token}`,
      accept: "application/vnd.github+json",
      "x-github-api-version": "2022-11-28",
      "content-type": "application/json",
      "user-agent": "stig-verwaltung",
    },
    body: init.body === undefined ? undefined : JSON.stringify(init.body),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`GitHub antwortete mit ${res.status}${text ? `: ${text.slice(0, 200)}` : ""}`);
  }
  return (res.status === 204 ? null : await res.json()) as T;
}

// ---------------------------------------------------------------------------
// Zustand bei GitHub lesen
// ---------------------------------------------------------------------------

export interface PrStand {
  nummer: number;
  url: string;
  offen: boolean;
  zusammengefuehrt: boolean;
  sha: string;
  pruefung: "laeuft" | "gruen" | "rot" | "keine";
}

/**
 * Was die Prüfläufe zu einem Stand sagen. Grün nur, wenn es Läufe gibt
 * und alle erfolgreich (oder übersprungen) sind. Keine Läufe heißt nicht
 * grün -- ein Pull Request ohne Prüfung ist nicht geprüft.
 */
export function bewertePruefung(
  laeufe: Array<{ status: string; conclusion: string | null }>,
): PrStand["pruefung"] {
  if (laeufe.length === 0) return "keine";
  if (laeufe.some((l) => l.status !== "completed")) return "laeuft";
  const gut = new Set(["success", "skipped", "neutral"]);
  return laeufe.every((l) => gut.has(l.conclusion ?? "")) ? "gruen" : "rot";
}

/** Welcher Status im Portal aus dem Stand bei GitHub folgt. */
export function statusAus(pr: PrStand | null, bisher: WunschStatus): WunschStatus {
  if (bisher === "verworfen" || bisher === "uebernommen") return bisher;
  if (!pr) return bisher === "fehler" ? "fehler" : "in_arbeit";
  if (pr.zusammengefuehrt) return "uebernommen";
  if (!pr.offen) return "verworfen";
  return "zur_pruefung";
}

export async function prFuer(issue: number, holen?: Holer): Promise<PrStand | null> {
  const [besitzer] = repo().split("/");
  const liste = await gh<Array<{ number: number; html_url: string; state: string; merged_at: string | null; head: { sha: string } }>>(
    `/pulls?state=all&head=${encodeURIComponent(`${besitzer}:${zweigFuer(issue)}`)}`,
    {},
    holen,
  );
  const pr = liste[0];
  if (!pr) return null;
  const laeufe = await gh<{ check_runs: Array<{ status: string; conclusion: string | null }> }>(
    `/commits/${pr.head.sha}/check-runs?per_page=50`,
    {},
    holen,
  );
  return {
    nummer: pr.number,
    url: pr.html_url,
    offen: pr.state === "open",
    zusammengefuehrt: !!pr.merged_at,
    sha: pr.head.sha,
    pruefung: bewertePruefung(laeufe.check_runs ?? []),
  };
}

// ---------------------------------------------------------------------------
// Datenbank und Aktionen
// ---------------------------------------------------------------------------

export interface WunschZeile {
  id: string;
  titel: string;
  beschreibung: string;
  status: WunschStatus;
  issue_nummer: number | null;
  pr_nummer: number | null;
  pr_url: string | null;
  hinweis: string | null;
  angelegt_von: string;
  angelegt_am: string;
}

export async function ladeWuensche(): Promise<WunschZeile[]> {
  return query<WunschZeile>(
    `SELECT id, titel, beschreibung, status, issue_nummer, pr_nummer, pr_url, hinweis,
            angelegt_von, angelegt_am::text
       FROM wunsch ORDER BY angelegt_am DESC LIMIT 100`,
  );
}

export type Ergebnis = { ok: true; hinweis?: string } | { ok: false; fehler: string };

export async function reicheEin(
  w: { titel: string; beschreibung: string; von: string },
  holen?: Holer,
): Promise<Ergebnis> {
  const titel = w.titel.trim().slice(0, 140);
  const beschreibung = w.beschreibung.trim().slice(0, 8000);
  if (titel.length < 3) return { ok: false, fehler: "Der Titel fehlt." };
  if (beschreibung.length < 10) return { ok: false, fehler: "Bitte etwas genauer beschreiben." };

  const [z] = await query<{ id: string }>(
    `INSERT INTO wunsch (titel, beschreibung, angelegt_von) VALUES ($1, $2, $3) RETURNING id`,
    [titel, beschreibung, w.von],
  );
  try {
    const issue = await gh<{ number: number }>(
      `/issues`,
      { method: "POST", body: { title: titel, body: issueText(beschreibung, w.von), labels: [ETIKETT] } },
      holen,
    );
    await query(
      `UPDATE wunsch SET issue_nummer = $2, status = 'in_arbeit', aktualisiert_am = now() WHERE id = $1`,
      [z.id, issue.number],
    );
    return { ok: true };
  } catch (e) {
    await query(
      `UPDATE wunsch SET status = 'fehler', hinweis = $2, aktualisiert_am = now() WHERE id = $1`,
      [z.id, (e as Error).message.slice(0, 500)],
    );
    return { ok: false, fehler: (e as Error).message };
  }
}

async function ladeWunsch(id: string): Promise<WunschZeile | null> {
  return one<WunschZeile>(
    `SELECT id, titel, beschreibung, status, issue_nummer, pr_nummer, pr_url, hinweis,
            angelegt_von, angelegt_am::text
       FROM wunsch WHERE id = $1`,
    [id],
  );
}

/** Holt den Stand bei GitHub und schreibt ihn zurück. */
export async function aktualisiere(id: string, holen?: Holer): Promise<Ergebnis & { pr?: PrStand | null }> {
  const w = await ladeWunsch(id);
  if (!w || !w.issue_nummer) return { ok: false, fehler: "Noch nicht bei GitHub eingereicht." };
  try {
    const pr = await prFuer(w.issue_nummer, holen);
    const status = statusAus(pr, w.status);
    const hinweis =
      pr && pr.offen
        ? pr.pruefung === "gruen"
          ? "Prüfung grün."
          : pr.pruefung === "rot"
            ? "Prüfung fehlgeschlagen -- mit „Nachbessern“ der KI sagen, was zu tun ist."
            : "Prüfung läuft."
        : null;
    await query(
      `UPDATE wunsch SET status = $2, pr_nummer = $3, pr_url = $4, hinweis = $5, aktualisiert_am = now()
        WHERE id = $1`,
      [id, status, pr?.nummer ?? null, pr?.url ?? null, hinweis],
    );
    return { ok: true, pr };
  } catch (e) {
    return { ok: false, fehler: (e as Error).message };
  }
}

export async function uebernimm(id: string, wer: string, holen?: Holer): Promise<Ergebnis> {
  const w = await ladeWunsch(id);
  if (!w?.issue_nummer) return { ok: false, fehler: "Nicht gefunden." };
  const pr = await prFuer(w.issue_nummer, holen);
  if (!pr || !pr.offen) return { ok: false, fehler: "Es gibt keinen offenen Pull Request." };
  if (pr.pruefung !== "gruen") {
    return { ok: false, fehler: "Die Prüfung ist nicht grün. Übernommen wird nur, was geprüft ist." };
  }
  await gh(`/pulls/${pr.nummer}/merge`, { method: "PUT", body: { merge_method: "merge", sha: pr.sha } }, holen);
  await query(
    `UPDATE wunsch SET status = 'uebernommen', entschieden_von = $2, entschieden_am = now(),
            hinweis = 'Wird eingespielt -- in wenigen Minuten live.', aktualisiert_am = now()
      WHERE id = $1`,
    [id, wer],
  );
  return { ok: true, hinweis: "Übernommen. Das Einspielen läuft." };
}

export async function verwirfWunsch(id: string, wer: string, holen?: Holer): Promise<Ergebnis> {
  const w = await ladeWunsch(id);
  if (!w) return { ok: false, fehler: "Nicht gefunden." };
  if (w.issue_nummer) {
    const pr = await prFuer(w.issue_nummer, holen).catch(() => null);
    if (pr?.offen) await gh(`/pulls/${pr.nummer}`, { method: "PATCH", body: { state: "closed" } }, holen);
    await gh(`/issues/${w.issue_nummer}`, { method: "PATCH", body: { state: "closed", state_reason: "not_planned" } }, holen);
  }
  await query(
    `UPDATE wunsch SET status = 'verworfen', entschieden_von = $2, entschieden_am = now(), aktualisiert_am = now()
      WHERE id = $1`,
    [id, wer],
  );
  return { ok: true };
}

/** Rückmeldung an die KI: Kommentar, dann das Etikett neu setzen -- das startet den Lauf. */
export async function bessereNach(id: string, text: string, wer: string, holen?: Holer): Promise<Ergebnis> {
  const w = await ladeWunsch(id);
  if (!w?.issue_nummer) return { ok: false, fehler: "Nicht gefunden." };
  const t = text.trim().slice(0, 4000);
  if (t.length < 5) return { ok: false, fehler: "Bitte schreiben, was anders werden soll." };
  await gh(`/issues/${w.issue_nummer}/comments`, { method: "POST", body: { body: `Nachbessern (${wer}):\n\n${t}` } }, holen);
  await gh(`/issues/${w.issue_nummer}/labels/${ETIKETT}`, { method: "DELETE" }, holen).catch(() => null);
  await gh(`/issues/${w.issue_nummer}/labels`, { method: "POST", body: { labels: [ETIKETT] } }, holen);
  await query(
    `UPDATE wunsch SET status = 'in_arbeit', hinweis = 'Die KI bessert nach.', aktualisiert_am = now() WHERE id = $1`,
    [id],
  );
  return { ok: true };
}
