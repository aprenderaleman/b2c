"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import type { Block, Deck, Slide } from "@/lib/trial-decks";

/**
 * Visor de presentaciones propio (reemplaza Gamma, Gelfis 2026-11-29).
 * Lienzo 16:9 fijo (1280×720) escalado a la ventana — se ve igual al
 * compartir pantalla en el aula. Navegación: ← → / espacio / RePág-AvPág,
 * Inicio/Fin, F = pantalla completa, clic derecha/izquierda.
 *
 * v2 (Gelfis 2026-11-29): color de acento por nivel (--accent), diálogos
 * tipo chat, ilustraciones (portada a pantalla completa y diseño
 * dividido) y revelado paso a paso: los bloques con `step` aparecen al
 * pulsar "siguiente" antes de pasar de diapositiva (p. ej. la solución).
 */

const W = 1280;
const H = 720;
const maxStep = (s: Slide) => Math.max(0, ...(s.blocks ?? []).map(b => b.step ?? 0));

export function SlideDeck({ deck }: { deck: Deck }) {
  const [i, setI] = useState(0);
  const [step, setStep] = useState(0);
  const [scale, setScale] = useState(1);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const n = deck.slides.length;

  const next = useCallback(() => {
    if (step < maxStep(deck.slides[i])) { setStep(s => s + 1); return; }
    if (i < n - 1) { setI(i + 1); setStep(0); }
  }, [deck.slides, i, n, step]);

  const prev = useCallback(() => {
    if (step > 0) { setStep(s => s - 1); return; }
    if (i > 0) { setI(i - 1); setStep(maxStep(deck.slides[i - 1])); }
  }, [deck.slides, i, step]);

  useEffect(() => {
    const fit = () => setScale(Math.min(window.innerWidth / W, (window.innerHeight - 44) / H));
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, []);

  const toggleFs = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
    else rootRef.current?.requestFullscreen().catch(() => {});
  }, []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (["ArrowRight", "PageDown", " ", "Enter"].includes(e.key)) { e.preventDefault(); next(); }
      else if (["ArrowLeft", "PageUp", "Backspace"].includes(e.key)) { e.preventDefault(); prev(); }
      else if (e.key === "Home") { setI(0); setStep(0); }
      else if (e.key === "End") { setI(n - 1); setStep(0); }
      else if (e.key.toLowerCase() === "f") toggleFs();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [next, prev, n, toggleFs]);

  const slide = deck.slides[i];
  const pending = maxStep(slide) - step;

  return (
    <div
      ref={rootRef}
      className="fixed inset-0 z-50 bg-[#0A1C33] text-white select-none flex flex-col"
      style={{ "--accent": deck.accent } as CSSProperties}
    >
      <style>{`
        @keyframes deckIn { from { opacity: 0; } to { opacity: 1; } }
        .deck-in { animation: deckIn .35s ease-out both; }
        @media (prefers-reduced-motion: reduce) { .deck-in { animation: none; } }
      `}</style>
      <div className="flex-1 flex items-center justify-center overflow-hidden">
        <div
          onClick={(e) => {
            const r = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
            if (e.clientX - r.left > r.width / 2) next(); else prev();
          }}
          style={{ width: W, height: H, transform: `scale(${scale})`, transformOrigin: "center" }}
          lang="de"
          className="relative shrink-0 overflow-hidden rounded-xl bg-[#0F2847] shadow-2xl cursor-pointer [hyphens:auto] [overflow-wrap:break-word]"
        >
          <SlideView key={i} slide={slide} step={step} label={deck.label} />
        </div>
      </div>

      <div className="h-11 shrink-0 flex items-center gap-3 px-4 text-xs text-white/70 bg-black/30">
        <button type="button" onClick={prev} disabled={i === 0 && step === 0} className="px-2 py-1 rounded hover:bg-white/10 disabled:opacity-30">← Anterior</button>
        <span className="tabular-nums">{i + 1} / {n}</span>
        <button type="button" onClick={next} disabled={i === n - 1 && pending === 0} className="px-2 py-1 rounded hover:bg-white/10 disabled:opacity-30">
          {pending > 0 ? "Mostrar solución →" : "Siguiente →"}
        </button>
        <div className="flex-1 h-1 rounded-full bg-white/10 overflow-hidden">
          <div className="h-full transition-all" style={{ width: `${((i + 1) / n) * 100}%`, background: "var(--accent)" }} />
        </div>
        <span className="hidden sm:inline text-white/40">← → para avanzar · F pantalla completa</span>
        <button type="button" onClick={toggleFs} className="px-2 py-1 rounded hover:bg-white/10">⛶ Pantalla completa</button>
      </div>
    </div>
  );
}

function Watermark({ label }: { label: string }) {
  return (
    <div className="absolute right-10 bottom-7 text-[13px] font-semibold tracking-[0.2em] uppercase text-white/40 z-10">
      Aprender-Aleman.de · {label}
    </div>
  );
}

/**
 * Ajuste automático (Gelfis 2026-11-30: "hay diapositivas que no se ven
 * enteras"). Si el contenido no cabe en el área disponible, lo reduce
 * hasta que entre entero — en una presentación no hay scroll. Mide de
 * nuevo al cambiar de paso/diapositiva y cuando cargan fuentes o
 * imágenes (ResizeObserver sobre el contenido; la escala por transform
 * no cambia su tamaño de layout, así que no hay bucle).
 */
function FitBox({ children, center = false, measureKey }: { children: ReactNode; center?: boolean; measureKey?: unknown }) {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);

  // Estilo aplicado directamente al DOM (no estado de React): para medir
  // la altura NATURAL hay que quitar la escala y el min-height escalado,
  // medir y volver a aplicar, todo en el mismo tick.
  const measure = useCallback(() => {
    const outer = outerRef.current, inner = innerRef.current;
    if (!outer || !inner) return;
    inner.style.transform = "";
    inner.style.width = "";
    inner.style.minHeight = "";
    const avail = outer.clientHeight;
    const need = inner.scrollHeight;
    if (need > avail + 1) {
      const s = Math.max(0.5, avail / need);
      inner.style.transformOrigin = "top left";
      inner.style.transform = `scale(${s})`;
      inner.style.width = `${100 / s}%`;
      inner.style.minHeight = `${100 / s}%`;
    }
  }, []);

  // Se re-mide en cada paso revelado (measureKey) de forma síncrona…
  useLayoutEffect(() => { measure(); }, [measure, measureKey]);

  // …y cuando cargan fuentes o imágenes (puede llegar con retraso).
  useEffect(() => {
    const inner = innerRef.current, outer = outerRef.current;
    if (!inner || !outer) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(outer);
    document.fonts?.ready.then(() => measure()).catch(() => {});
    return () => ro.disconnect();
  }, [measure]);

  return (
    <div ref={outerRef} className="h-full w-full overflow-hidden">
      <div ref={innerRef} className={`min-h-full flex flex-col ${center ? "justify-center" : ""}`}>
        {children}
      </div>
    </div>
  );
}

function SlideView({ slide, step, label }: { slide: Slide; step: number; label: string }) {
  // ── Portada / cierre: ilustración a pantalla completa ──
  if (slide.variant === "cover" || slide.variant === "end") {
    const isCover = slide.variant === "cover";
    return (
      <div className="absolute inset-0">
        {slide.image && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={slide.image} alt="" className="absolute inset-0 w-full h-full object-cover" />
        )}
        {/* Velo para que el texto lea bien sobre la ilustración. */}
        <div className="absolute inset-0 bg-gradient-to-r from-[#0F2847] via-[#0F2847]/85 to-[#0F2847]/10" />
        <div className="absolute left-0 top-0 h-full w-2" style={{ background: "var(--accent)" }} />
        <div className="relative h-full px-24 py-14 max-w-[820px]">
          <FitBox center>
            {slide.eyebrow && <div className="deck-in text-[18px] font-semibold uppercase tracking-[0.2em] mb-6" style={{ color: "var(--accent)" }}>{slide.eyebrow}</div>}
            <h1 className={`deck-in ${slide.title.length > 34 ? "text-[54px]" : isCover ? "text-[68px]" : "text-[64px]"} leading-[1.05] font-extrabold tracking-tight`} style={{ textWrap: "balance" }}>{slide.title}</h1>
            {slide.subtitle && <p className="deck-in mt-5 text-[28px] text-white/75">{slide.subtitle}</p>}
            {!isCover && (
              <div className="mt-8 flex flex-col gap-5">
                {(slide.blocks ?? []).map((b, idx) => <BlockView key={idx} b={b} />)}
              </div>
            )}
          </FitBox>
        </div>
        <Watermark label={label} />
      </div>
    );
  }

  // ── Diapositiva normal (dividida si lleva ilustración) ──
  const visible = (slide.blocks ?? []).filter(b => (b.step ?? 0) <= step);
  const split = Boolean(slide.image);
  return (
    <div className="absolute inset-0 flex">
      <div className="absolute left-0 top-0 h-full w-2 z-10" style={{ background: "var(--accent)" }} />
      <div className={`${split ? "w-[62%]" : "w-full"} h-full px-20 pt-16 pb-16`}>
        <FitBox measureKey={step}>
          {slide.eyebrow && <div className="text-[15px] font-semibold uppercase tracking-[0.18em] mb-3" style={{ color: "var(--accent)" }}>{slide.eyebrow}</div>}
          <h2 className="deck-in text-[48px] leading-tight font-extrabold tracking-tight" style={{ textWrap: "balance" }}>{slide.title}</h2>
          {slide.subtitle && <p className="deck-in mt-2 text-[24px] text-white/60">{slide.subtitle}</p>}
          <div className="mt-9 flex-1 flex flex-col gap-6">
            {visible.map((b, idx) => (
              <div key={idx} className={`deck-in ${b.k === "tip" ? "mt-auto" : ""}`}>
                {(b.step ?? 0) > 0 && (
                  <div className="mb-2 text-[14px] font-bold uppercase tracking-[0.18em]" style={{ color: "var(--accent)" }}>✓ Lösung — solución</div>
                )}
                <BlockView b={b} narrow={split} />
              </div>
            ))}
          </div>
        </FitBox>
      </div>
      {split && (
        <div className="relative w-[38%] h-full">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={slide.image} alt="" className="absolute inset-0 w-full h-full object-cover" />
          <div className="absolute inset-0 bg-gradient-to-r from-[#0F2847] via-[#0F2847]/20 to-transparent" />
        </div>
      )}
      <Watermark label={label} />
    </div>
  );
}

function BlockView({ b, narrow = false }: { b: Block; narrow?: boolean }) {
  switch (b.k) {
    case "p":
      return <p className="text-[26px] leading-relaxed text-white/90 max-w-[1050px]">{b.text}</p>;

    case "pairs": {
      // Muchos términos cortos → 3 columnas; largos (conectores C1) → 2.
      const maxLen = Math.max(...b.items.map(([de]) => de.length));
      const cols = b.big || b.items.length <= 4 ? "grid-cols-1" : maxLen > 14 ? "grid-cols-2" : "grid-cols-3";
      return (
        <div className={`grid ${cols} gap-x-10 gap-y-3`}>
          {b.items.map(([de, es], i) => (
            <div key={i} className={`flex items-baseline gap-4 ${b.big ? "border-b border-white/10 pb-2.5" : ""}`}>
              <span className={`${b.big ? "text-[30px]" : "text-[28px]"} font-bold text-white`}>{de}</span>
              <span className={`${b.big ? "text-[22px]" : "text-[20px]"} text-white/55`}>{es}</span>
            </div>
          ))}
        </div>
      );
    }

    case "formula":
      return (
        <div className="flex items-center gap-4 flex-wrap">
          {b.parts.map((p, i) => (
            <div key={i} className="flex items-center gap-4">
              {i > 0 && <span className="text-[40px] font-bold" style={{ color: "var(--accent)" }}>+</span>}
              <span className="rounded-2xl bg-white/10 border border-white/15 px-7 py-4 text-[28px] font-bold uppercase tracking-wide">{p}</span>
            </div>
          ))}
        </div>
      );

    case "example":
      return (
        <div className="rounded-2xl bg-white/[0.06] border-l-4 px-8 py-5" style={{ borderColor: "var(--accent)" }}>
          <div className="text-[34px] font-bold text-white">{b.text}</div>
          {b.note && <div className="mt-1 text-[20px] text-white/60">{b.note}</div>}
        </div>
      );

    case "dialog": {
      // Chat: el primer hablante a la izquierda, el otro a la derecha.
      const first = b.lines[0]?.[0];
      return (
        <div className="flex flex-col gap-2.5 max-w-[1000px]">
          {b.lines.map(([who, line], i) => {
            const left = who === first;
            return (
              <div key={i} className={`flex ${left ? "justify-start" : "justify-end"}`}>
                <div
                  className={`max-w-[78%] rounded-2xl px-5 py-2.5 ${left ? "rounded-bl-md bg-white/10" : "rounded-br-md"}`}
                  style={left ? undefined : { background: "color-mix(in srgb, var(--accent) 28%, transparent)" }}
                >
                  <div className="text-[13px] font-bold uppercase tracking-wide mb-0.5" style={{ color: "var(--accent)" }}>{who}</div>
                  <div className="text-[23px] leading-snug text-white">{line}</div>
                </div>
              </div>
            );
          })}
        </div>
      );
    }

    case "list": {
      const Tag = b.ordered ? "ol" : "ul";
      return (
        <Tag className={`${b.ordered ? "list-decimal" : "list-disc"} pl-9 space-y-3 text-[28px] text-white/95 marker:text-[var(--accent)]`}>
          {b.items.map((it, i) => <li key={i}>{it}</li>)}
        </Tag>
      );
    }

    case "cards": {
      // Con ilustración al lado hay poco ancho: tarjetas apiladas.
      const cols = narrow ? "grid-cols-1" : b.items.length === 3 ? "grid-cols-3" : "grid-cols-2";
      return (
        <div className={`grid ${cols} gap-5`}>
          {b.items.map(([t, d], i) => (
            <div key={i} className="min-w-0 rounded-2xl bg-white/[0.07] border border-white/10 p-6 border-t-4" style={{ borderTopColor: "var(--accent)" }}>
              <div className="text-[25px] font-bold text-white leading-snug min-w-0">{t}</div>
              <div className="mt-2 text-[20px] text-white/65 leading-snug">{d}</div>
            </div>
          ))}
        </div>
      );
    }

    case "table":
      return (
        <table className="w-full max-w-[900px] text-[28px] border-collapse">
          <thead>
            <tr>{b.head.map((h, i) => <th key={i} className="text-left font-semibold pb-3 pr-6" style={{ color: "var(--accent)" }}>{h}</th>)}</tr>
          </thead>
          <tbody>
            {b.rows.map((r, i) => (
              <tr key={i} className="border-t border-white/10">
                {r.map((c, j) => <td key={j} className={`py-3 pr-6 ${j === 0 ? "text-white/55 text-[22px]" : "font-bold"}`}>{c}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      );

    case "tip":
      return (
        <div className="flex items-start gap-3 text-[24px] font-semibold" style={{ color: "var(--accent)" }}>
          <span aria-hidden>👉</span><span>{b.text}</span>
        </div>
      );

    case "blanks":
      return (
        <div className="flex flex-col gap-4">
          {b.items.map((it, i) => (
            <div key={i} className="flex items-baseline gap-4 text-[30px]">
              <span className="font-bold">{it}</span>
              <span className="flex-1 max-w-[420px] border-b-2 border-dashed border-white/30" />
            </div>
          ))}
        </div>
      );
  }
}
