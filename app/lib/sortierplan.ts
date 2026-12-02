/**
 * Import mit Sortierplan: die iCloud-Ablage geordnet in die Akten.
 *
 * WARUM ES DAS GIBT (02.12.2026)
 *
 * "Ordner hochladen" übernimmt einen iCloud-Ordner so, wie er ist. Für die
 * einmalige Übernahme war das zu wenig: Stephans Ordner sind über Jahre
 * gewachsen, mit Kopien, Entwürfen, Arbeitsdateien und Privatem dazwischen.
 * Gewollt war eine Ablage, die nach Haus und Thema geordnet ist.
 *
 * Darum gibt es einen Sortierplan: je Datei, wohin sie kommt (Bereich,
 * Haus, Ordner) und unter welchem Namen, welcher Art und welchem Datum.
 * Der Plan wird vorher geprüft. Der Browser liest die gewählten Ordner, nimmt
 * nur die Dateien, die im Plan stehen, und legt jede einzeln ab.
 *
 * Diese Datei läuft im Browser (components/AktenImport.tsx) und hat darum
 * keine Abhängigkeiten. Was der Server prüft, steht in lib/akten-angabe.ts.
 *
 * Der Plan enthält Namen von Mietern. Er kommt deshalb nie ins Repository,
 * sondern wird auf der Seite eingefügt und bleibt im Browser.
 */

export interface PlanEintrag {
  /** Pfad der Datei, ab dem gewählten Ordner: "Gießen/Makler/Exposé.pdf". */
  pfad: string;
  /** Kürzel des Mandanten: "stig", "hofmann". */
  bereich: string;
  /** Name des Hauses wie in der Verwaltung, oder "Allgemein". */
  haus: string;
  ordner: string;
  bezeichnung?: string | null;
  art?: string | null;
  datum?: string | null;
}

/** Gleiche Schreibweise für Vergleiche: macOS liefert Umlaute zerlegt (NFD). */
export function normalisierePfad(p: string): string {
  return String(p ?? "")
    .normalize("NFC")
    .replace(/\\/g, "/")
    .split("/")
    .map((s) => s.trim())
    .filter(Boolean)
    .join("/");
}

const DATUM = /^\d{4}-\d{2}-\d{2}$/;

export function datumOderNull(roh: unknown): string | null {
  const d = String(roh ?? "").trim();
  if (!DATUM.test(d)) return null;
  const t = new Date(d + "T00:00:00Z");
  return Number.isNaN(t.getTime()) || t.toISOString().slice(0, 10) !== d ? null : d;
}

export function textOderNull(roh: unknown, max: number): string | null {
  const t = String(roh ?? "").replace(/\s+/g, " ").trim();
  return t ? t.slice(0, max) : null;
}

/**
 * Liest den Plan. Unbrauchbare Zeilen fallen heraus und werden gezählt --
 * ein Tippfehler in einer Zeile soll nicht den ganzen Import aufhalten.
 */
export function leseSortierplan(text: string): { eintraege: PlanEintrag[]; verworfen: number } {
  let roh: unknown;
  try {
    roh = JSON.parse(text);
  } catch {
    throw new Error("Der Sortierplan ist kein gültiges JSON.");
  }
  if (!Array.isArray(roh)) throw new Error("Der Sortierplan muss eine Liste sein.");
  const eintraege: PlanEintrag[] = [];
  let verworfen = 0;
  const gesehen = new Set<string>();
  for (const z of roh as Array<Record<string, unknown>>) {
    const pfad = normalisierePfad(String(z?.pfad ?? ""));
    const bereich = String(z?.bereich ?? "").trim().toLowerCase();
    const haus = textOderNull(z?.haus, 120);
    if (!pfad || !/^[a-z0-9-]{2,20}$/.test(bereich) || !haus || gesehen.has(pfad)) {
      verworfen++;
      continue;
    }
    gesehen.add(pfad);
    const art = textOderNull(z?.art, 40);
    eintraege.push({
      pfad,
      bereich,
      haus,
      ordner: normalisierePfad(String(z?.ordner ?? "")),
      bezeichnung: textOderNull(z?.bezeichnung, 200),
      art,
      datum: datumOderNull(z?.datum),
    });
  }
  return { eintraege, verworfen };
}

/**
 * Sucht den Eintrag zu einem Pfad, wie ihn der Browser meldet.
 *
 * Wer den Ordner "Gießen" wählt, bekommt "Gießen/Makler/x.pdf". Wer den
 * Ordner darüber wählt, bekommt "1 Projekte/Gießen/Makler/x.pdf". Beides
 * soll passen: Es wird von vorn Stufe um Stufe gekürzt, bis ein Eintrag
 * passt. Der längste Treffer gewinnt, also zuerst der ganze Pfad.
 */
export function findeEintrag(
  plan: Map<string, PlanEintrag>,
  relativ: string,
): PlanEintrag | null {
  const teile = normalisierePfad(relativ).split("/");
  for (let i = 0; i < teile.length; i++) {
    const e = plan.get(teile.slice(i).join("/"));
    if (e) return e;
  }
  return null;
}
