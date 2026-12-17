"use client";

import { useRouter } from "next/navigation";
import { SPRACH_KEKS, type Sprache } from "@/lib/mietertexte";

function merke(s: Sprache) {
  document.cookie = `${SPRACH_KEKS}=${s}; path=/; max-age=31536000; samesite=lax`;
}

export function MieterSprachwahl({ sprache }: { sprache: Sprache }) {
  const router = useRouter();
  function waehle(s: Sprache) {
    merke(s);
    router.refresh();
  }
  return (
    <div className="sprachwahl" role="group" aria-label="Sprache / Language">
      {(["de", "en"] as const).map((s) => (
        <button
          key={s}
          type="button"
          data-art="still"
          lang={s}
          aria-pressed={s === sprache}
          onClick={() => waehle(s)}
        >
          {s === "de" ? "Deutsch" : "English"}
        </button>
      ))}
    </div>
  );
}
