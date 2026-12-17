"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { BUCHUNG, type Buchungstexte } from "@/lib/buchungstexte";
import type { Sprache } from "@/lib/mietertexte";

type Vorgabe = { name: string; geburtsdatum: string; geburtsort: string; strasse: string; ort: string; telefon: string };

/** Angaben, Vertrag lesen, unterschreiben. Drei Schritte auf einer Seite. */
export function Buchungsablauf(p: {
  code: string; sprache: Sprache; stand: string | null; frueher: boolean; vorgabe: Vorgabe;
}) {
  const t = BUCHUNG[p.sprache];
  const router = useRouter();
  const [w, setW] = useState(p.vorgabe);
  const [bearbeiten, setBearbeiten] = useState(!p.stand);
  const [laeuft, setLaeuft] = useState(false);
  const [falsch, setFalsch] = useState<string[]>([]);
  const [grund, setGrund] = useState("");
  const [gelesen, setGelesen] = useState(false);
  const [frueher, setFrueher] = useState(false);
  const bild = useRef<string | null>(null);

  async function sende(k: object): Promise<boolean> {
    setLaeuft(true);
    setGrund("");
    setFalsch([]);
    const r = await fetch("/api/oeffentlich/buchung", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ code: p.code, ...k }),
    }).catch(() => null);
    const d = (await r?.json().catch(() => null)) as { grund?: string; felder?: string[] } | null;
    setLaeuft(false);
    if (r?.ok) return true;
    setGrund(d?.grund ?? "nicht");
    setFalsch(d?.felder ?? []);
    return false;
  }
  const meldung = grund && (
    <p className="rueckmeldung" data-art="fehler" role="alert">{t[`f_${grund}` as keyof Buchungstexte] ?? t.f_nicht}</p>
  );

  const feld = (k: keyof Vorgabe, typ = "text", auto = "on") => (
    <label>
      {t[k as keyof Buchungstexte]}
      <input
        className="feld" type={typ} required autoComplete={auto} value={w[k]} name={k}
        aria-invalid={falsch.includes(k) || undefined}
        onChange={(e) => setW({ ...w, [k]: e.target.value })}
      />
      {falsch.includes(k) && <span className="rueckmeldung" data-art="fehler">{t[`f_${k}` as keyof Buchungstexte]}</span>}
    </label>
  );

  if (bearbeiten) {
    return (
      <section>
        <h2>{t.s1}</h2>
        <p className="hinweis">{t.s1Text}</p>
        <form
          className="buchung-formular"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await sende({ aktion: "daten", ...w })) {
              setBearbeiten(false);
              setGelesen(false);
              router.refresh();
            }
          }}
        >
          {feld("name", "text", "name")}
          {feld("geburtsdatum", "date", "bday")}
          {feld("geburtsort")}
          {feld("strasse", "text", "street-address")}
          {feld("ort")}
          {feld("telefon", "tel", "tel")}
          {meldung}
          <div className="knopfreihe">
            <button type="submit" disabled={laeuft}>{laeuft ? t.moment : t.weiter}</button>
          </div>
        </form>
      </section>
    );
  }

  return (
    <>
      <section>
        <h2>{t.s1}</h2>
        <p>{w.name}, {w.geburtsdatum.split("-").reverse().join(".")}, {w.geburtsort}<br />{w.strasse}, {w.ort}<br />{w.telefon}</p>
        <button type="button" data-art="still" onClick={() => setBearbeiten(true)}>{t.aendern}</button>
      </section>
      <section>
        <h2>{t.s2}</h2>
        <p className="hinweis">{t.s2Text}</p>
        <p><a className="knopf" href={`/buchen/${p.code}/vertrag`} target="_blank" rel="noreferrer">{t.oeffnen}</a></p>
      </section>
      <section>
        <h2>{t.s3}</h2>
        <p className="hinweis">{t.s3Text}</p>
        <Unterschriftsfeld t={t} name={w.name} aendern={(b) => { bild.current = b; }} />
        <label className="haken">
          <input type="checkbox" checked={gelesen} onChange={(e) => setGelesen(e.target.checked)} />
          <span>{t.gelesen}</span>
        </label>
        {p.frueher && (
          <label className="haken">
            <input type="checkbox" checked={frueher} onChange={(e) => setFrueher(e.target.checked)} />
            <span>{t.frueher}</span>
          </label>
        )}
        {meldung}
        <div className="knopfreihe">
          <button
            type="button" disabled={laeuft || !p.stand}
            onClick={async () => {
              if (!bild.current) return setGrund("unterschrift");
              if (!gelesen || (p.frueher && !frueher)) return setGrund("haken");
              if (await sende({ aktion: "unterschreiben", stand: p.stand, unterschrift: bild.current, gelesen, frueher })) {
                router.refresh();
                window.scrollTo(0, 0);
              }
            }}
          >
            {laeuft ? t.moment : t.unterschreiben}
          </button>
        </div>
        <p className="hinweis">{t.nachher}</p>
      </section>
    </>
  );
}

/**
 * Zeichenfläche. Wer nicht zeichnen kann oder mag (Tastatur, Vorleseprogramm),
 * setzt den Namen ein.
 */
function Unterschriftsfeld({ t, name, aendern }: { t: Buchungstexte; name: string; aendern: (b: string | null) => void }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const strich = useRef<{ x: number; y: number } | null>(null);
  const laenge = useRef(0);

  useEffect(() => {
    const c = ref.current!;
    const r = Math.min(2, window.devicePixelRatio || 1);
    c.width = c.clientWidth * r;
    c.height = c.clientHeight * r;
    const g = c.getContext("2d")!;
    g.scale(r, r);
    g.lineWidth = 2.4;
    g.lineCap = g.lineJoin = "round";
    g.strokeStyle = g.fillStyle = "#14143c";
  }, []);

  const ort = (e: React.PointerEvent) => {
    const k = ref.current!.getBoundingClientRect();
    return { x: e.clientX - k.left, y: e.clientY - k.top };
  };
  const leeren = () => {
    const c = ref.current!;
    const g = c.getContext("2d")!;
    g.save();
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, c.width, c.height);
    g.restore();
    laenge.current = 0;
    aendern(null);
  };

  return (
    <div className="unterschriftsfeld">
      <canvas
        ref={ref} role="img" aria-label={t.s3Feld}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          strich.current = ort(e);
        }}
        onPointerMove={(e) => {
          if (!strich.current) return;
          const g = ref.current!.getContext("2d")!;
          const n = ort(e);
          g.beginPath();
          g.moveTo(strich.current.x, strich.current.y);
          g.lineTo(n.x, n.y);
          g.stroke();
          laenge.current += Math.hypot(n.x - strich.current.x, n.y - strich.current.y);
          strich.current = n;
        }}
        onPointerUp={() => {
          strich.current = null;
          // Ein versehentlicher Tipp ist keine Unterschrift.
          if (laenge.current > 40) aendern(ref.current!.toDataURL("image/png"));
        }}
        onPointerCancel={() => { strich.current = null; }}
      />
      <div className="knopfreihe">
        <button type="button" data-art="still" onClick={leeren}>{t.nochmal}</button>
        <button
          type="button" data-art="still"
          onClick={() => {
            leeren();
            const c = ref.current!;
            const g = c.getContext("2d")!;
            let n = 34;
            do g.font = `italic ${n--}px "Snell Roundhand", "Segoe Script", cursive`;
            while (g.measureText(name).width > c.clientWidth - 24 && n > 12);
            g.fillText(name, 12, c.clientHeight / 2 + 10);
            aendern(c.toDataURL("image/png"));
          }}
        >
          {t.tippen}
        </button>
      </div>
    </div>
  );
}
