import Link from "next/link";

/**
 * Post: was hereinkommt und was hinausgeht, an einem Ort.
 *
 * Zwei Reiter statt eines eigenen Menüpunkts. Die Navigation ist bewusst
 * auf 13 Ziele begrenzt (tests/navigation.test.ts), und Eingang und
 * Ausgang sind zwei Seiten derselben Sache -- auf dem Telefon heißt der
 * Weg dorthin ohnehin schon "Post".
 */
export function PostReiter({ aktiv }: { aktiv: "eingang" | "ausgang" }) {
  const punkt = (ziel: "eingang" | "ausgang") => ({
    "data-aktiv": aktiv === ziel ? "ja" : "nein",
    "aria-current": aktiv === ziel ? ("page" as const) : undefined,
  });
  return (
    <div className="zeitraumwahl" style={{ marginTop: 0, marginBottom: "var(--abstand-4)" }}>
      <nav aria-label="Post">
        <Link href="/posteingang" {...punkt("eingang")}>
          Eingang
        </Link>
        <Link href="/briefe" {...punkt("ausgang")}>
          Ausgang
        </Link>
      </nav>
    </div>
  );
}
