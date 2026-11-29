"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Block, Deck, Slide } from "@/lib/trial-decks";

/**
 * Visor de presentaciones propio (reemplaza Gamma, Gelfis 2026-11-29).
 * Lienzo 16:9 fijo (1280×720) que se escala al tamaño de la ventana, así
 * se ve igual al compartir pantalla en el aula. Navegación: ← → / espacio
 * / RePág-AvPág, Inicio/Fin, F = pantalla completa, clic en la mitad
 * derecha/izquierda. Identidad visual de la plataforma: navy + warm.
 */

const W = 1280;
const H = 720;

export function SlideDeck({ deck }: { deck: Deck }) {
  const [i, setI] = useState(0);
  const [scale, setScale] = useState(1);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const n = deck.slides.length;

  const go = useCallback((d: number) => setI(x => Math.min(n - 1, Math.max(0, x + d))), [n]);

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
      if (["ArrowRight", "PageDown", " ", "Enter"].includes(e.key)) { e.preventDefault(); go(1); }
      else if (["ArrowLeft", "PageUp", "Backspace"].includes(e.key)) { e.preventDefault(); go(-1); }
      else if (e.key === "Home") setI(0);
      else if (e.key === "End") setI(n - 1);
      else if (e.key.toLowerCase() === "f") toggleFs();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [go, n, toggleFs]);

  const slide = deck.slides[i];

  return (
    <div ref={rootRef} className="fixed inset-0 z-50 bg-[#0A1C33] text-white select-none flex flex-col">
      <div className="flex-1 flex items-center justify-center overflow-hidden">
        <div
          onClick={(e) => {
            const r = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
            go(e.clientX - r.left > r.width / 2 ? 1 : -1);
          }}
          style={{ width: W, height: H, transform: `scale(${scale})`, transformOrigin: "center" }}
          className="relative shrink-0 overflow-hidden rounded-xl bg-[#0F2847] shadow-2xl cursor-pointer"
        >
          {/* Acento de marca: barra cálida a la izquierda + marca de agua. */}
          <div className="absolute left-0 top-0 h-full w-2 bg-[#F4A261]" />
          <div className="absolute right-10 bottom-7 text-[13px] font-semibold tracking-[0.2em] uppercase text-white/35">
            Aprender-Aleman.de · {deck.label}
          </div>
          <SlideView slide={slide} />
        </div>
      </div>

      {/* Barra de control (no forma parte del lienzo). */}
      <div className="h-11 shrink-0 flex items-center gap-3 px-4 text-xs text-white/70 bg-black/30">
        <button type="button" onClick={() => go(-1)} disabled={i === 0} className="px-2 py-1 rounded hover:bg-white/10 disabled:opacity-30">← Anterior</button>
        <span className="tabular-nums">{i + 1} / {n}</span>
        <button type="button" onClick={() => go(1)} disabled={i === n - 1} className="px-2 py-1 rounded hover:bg-white/10 disabled:opacity-30">Siguiente →</button>
        <div className="flex-1 h-1 rounded-full bg-white/10 overflow-hidden">
          <div className="h-full bg-[#F4A261] transition-all" style={{ width: `${((i + 1) / n) * 100}%` }} />
        </div>
        <span className="hidden sm:inline text-white/40">← → para avanzar · F pantalla completa</span>
        <button type="button" onClick={toggleFs} className="px-2 py-1 rounded hover:bg-white/10">⛶ Pantalla completa</button>
      </div>
    </div>
  );
}

function SlideView({ slide }: { slide: Slide }) {
  if (slide.variant === "cover") {
    return (
      <div className="h-full flex flex-col justify-center px-24">
        {slide.eyebrow && <div className="text-[18px] font-semibold uppercase tracking-[0.2em] text-[#F4A261] mb-6">{slide.eyebrow}</div>}
        <h1 className="text-[72px] leading-[1.05] font-extrabold tracking-tight max-w-[1000px]" style={{ textWrap: "balance" }}>{slide.title}</h1>
        {slide.subtitle && <p className="mt-6 text-[30px] text-white/70">{slide.subtitle}</p>}
      </div>
    );
  }
  const end = slide.variant === "end";
  return (
    <div className="h-full flex flex-col px-20 pt-16 pb-16">
      {slide.eyebrow && <div className="text-[15px] font-semibold uppercase tracking-[0.18em] text-[#F4A261] mb-3">{slide.eyebrow}</div>}
      <h2 className={`${end ? "text-[60px]" : "text-[48px]"} leading-tight font-extrabold tracking-tight`} style={{ textWrap: "balance" }}>{slide.title}</h2>
      {slide.subtitle && <p className="mt-2 text-[24px] text-white/60">{slide.subtitle}</p>}
      <div className="mt-9 flex-1 flex flex-col gap-6 min-h-0">
        {(slide.blocks ?? []).map((b, idx) => <BlockView key={idx} b={b} />)}
      </div>
    </div>
  );
}

function BlockView({ b }: { b: Block }) {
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
              {i > 0 && <span className="text-[40px] font-bold text-[#F4A261]">+</span>}
              <span className="rounded-2xl bg-white/10 border border-white/15 px-7 py-4 text-[28px] font-bold uppercase tracking-wide">{p}</span>
            </div>
          ))}
        </div>
      );

    case "example":
      return (
        <div className="rounded-2xl bg-[#F4A261]/[0.12] border-l-4 border-[#F4A261] px-8 py-5">
          <div className="text-[34px] font-bold text-white">{b.text}</div>
          {b.note && <div className="mt-1 text-[20px] text-white/60">{b.note}</div>}
        </div>
      );

    case "dialog":
      return (
        <div className="flex flex-col gap-2.5">
          {b.lines.map(([who, line], i) => (
            <div key={i} className="flex items-baseline gap-4">
              <span className="shrink-0 min-w-[56px] rounded-full bg-white/10 px-3 py-0.5 text-center text-[16px] font-semibold text-[#F4A261]">{who}</span>
              <span className="text-[24px] text-white/95 leading-snug">{line}</span>
            </div>
          ))}
        </div>
      );

    case "list": {
      const Tag = b.ordered ? "ol" : "ul";
      return (
        <Tag className={`${b.ordered ? "list-decimal" : "list-disc"} pl-9 space-y-3 text-[28px] text-white/95 marker:text-[#F4A261]`}>
          {b.items.map((it, i) => <li key={i}>{it}</li>)}
        </Tag>
      );
    }

    case "cards": {
      const cols = b.items.length === 2 ? "grid-cols-2" : b.items.length === 3 ? "grid-cols-3" : "grid-cols-2";
      return (
        <div className={`grid ${cols} gap-5`}>
          {b.items.map(([t, d], i) => (
            <div key={i} className="rounded-2xl bg-white/[0.07] border border-white/10 p-6">
              <div className="text-[25px] font-bold text-white leading-snug">{t}</div>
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
            <tr>{b.head.map((h, i) => <th key={i} className="text-left font-semibold text-[#F4A261] pb-3 pr-6">{h}</th>)}</tr>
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
        <div className="mt-auto flex items-start gap-3 text-[24px] text-[#F4A261] font-semibold">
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
