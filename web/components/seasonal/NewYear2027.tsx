"use client";

/**
 * Año Nuevo 2027 en todos los paneles (Gelfis 2026-12-31).
 * Activo del 31/12/2026 al 7/1/2027 (hora de Berlín); fuera de esas
 * fechas no pinta nada. Tres piezas:
 *   - NewYearBadge:   "✨ 2027" dorado en la cabecera.
 *   - NewYearBanner:  franja con cuenta atrás hasta medianoche y, desde
 *                     el 1/1, un saludo según el rol. Se puede cerrar
 *                     (vuelve al día siguiente).
 *   - NewYearFireworks: fuegos artificiales unos segundos, una vez al
 *                     día por navegador y al dar las 00:00 con la página
 *                     abierta. Respeta "reducir movimiento".
 */
import { useEffect, useRef, useState } from "react";

type Role = "superadmin" | "admin" | "teacher" | "student" | "closer" | "setter";

const START    = Date.parse("2026-12-30T23:00:00Z"); // 31/12/2026 00:00 Berlín
const MIDNIGHT = Date.parse("2026-12-31T23:00:00Z"); // 1/1/2027 00:00 Berlín
const END      = Date.parse("2027-01-07T23:00:00Z"); // 8/1/2027 00:00 Berlín

function useNow(intervalMs: number): number | null {
  const [now, setNow] = useState<number | null>(null);
  useEffect(() => {
    setNow(Date.now());
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

const active = (t: number) => t >= START && t < END;
const berlinDay = (t: number) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Berlin" }).format(new Date(t));

const GREETING: Record<Role, string> = {
  student:    "Que este sea el año de tu alemán. ¡Vamos por ese nivel! 🇩🇪",
  teacher:    "Gracias por cada clase de 2026. ¡Por un 2027 lleno de alumnos felices!",
  admin:      "¡Por un 2027 increíble para toda la academia!",
  superadmin: "¡Por un 2027 increíble para toda la academia!",
  closer:     "¡Que 2027 venga cargado de nuevos alumnos! 🚀",
  setter:     "¡Que 2027 venga cargado de nuevos alumnos! 🚀",
};

export function NewYearBadge() {
  const now = useNow(60_000);
  if (now === null || !active(now)) return null;
  return (
    <span
      aria-hidden
      className="ny-shimmer hidden sm:inline-flex items-center gap-1 rounded-full border border-amber-300/70 dark:border-amber-400/40 px-2.5 py-0.5 text-xs font-bold tracking-wide text-amber-700 dark:text-amber-300"
    >
      ✨ 2027
    </span>
  );
}

export function NewYearBanner({ role }: { role: Role }) {
  const now = useNow(1000);
  const [hidden, setHidden] = useState(true);
  useEffect(() => {
    if (now === null) return;
    setHidden(localStorage.getItem("ny2027_banner_closed") === berlinDay(now));
    // solo al montar / cambiar de día
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [now === null ? null : berlinDay(now)]);
  if (now === null || !active(now) || hidden) return null;

  const before = now < MIDNIGHT;
  let text: React.ReactNode;
  if (before) {
    const s = Math.max(0, Math.floor((MIDNIGHT - now) / 1000));
    const hh = String(Math.floor(s / 3600)).padStart(2, "0");
    const mm = String(Math.floor((s % 3600) / 60)).padStart(2, "0");
    const ss = String(s % 60).padStart(2, "0");
    text = (
      <>
        <strong>Últimas horas de 2026 🥂</strong>
        <span className="opacity-90"> · faltan </span>
        <span className="font-mono tabular-nums font-bold">{hh}:{mm}:{ss}</span>
        <span className="opacity-90"> para 2027 (hora de Alemania)</span>
      </>
    );
  } else {
    text = (
      <>
        <strong>¡Feliz Año Nuevo 2027! 🎆</strong>
        <span className="opacity-90"> {GREETING[role]}</span>
      </>
    );
  }

  return (
    <div className="ny-banner relative mb-4 overflow-hidden rounded-2xl px-4 py-3 pr-10 text-sm text-white shadow-lg">
      <div aria-hidden className="ny-stars pointer-events-none absolute inset-0" />
      <p className="relative">{text}</p>
      <button
        type="button"
        onClick={() => { localStorage.setItem("ny2027_banner_closed", berlinDay(Date.now())); setHidden(true); }}
        className="absolute right-2 top-1/2 -translate-y-1/2 rounded-full p-1.5 text-white/80 hover:bg-white/15 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-white"
        aria-label="Cerrar el saludo de Año Nuevo"
      >
        ✕
      </button>
    </div>
  );
}

export function NewYearFireworks() {
  const ref = useRef<HTMLCanvasElement | null>(null);
  const [show, setShow] = useState(false);

  useEffect(() => {
    const t = Date.now();
    if (!active(t)) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    // Una vez al día por navegador (desde el 1/1), y al dar las 00:00.
    if (t >= MIDNIGHT) {
      const key = "ny2027_fireworks_" + berlinDay(t);
      if (!localStorage.getItem(key)) { localStorage.setItem(key, "1"); setShow(true); }
      return;
    }
    const id = setTimeout(() => {
      localStorage.setItem("ny2027_fireworks_" + berlinDay(Date.now()), "1");
      setShow(true);
    }, MIDNIGHT - t);
    return () => clearTimeout(id);
  }, []);

  useEffect(() => {
    if (!show) return;
    const canvas = ref.current;
    const ctx = canvas?.getContext("2d");
    if (!canvas || !ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const resize = () => {
      canvas.width = window.innerWidth * dpr; canvas.height = window.innerHeight * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    resize();
    window.addEventListener("resize", resize);

    const COLORS = ["#F5C451", "#FFE08A", "#F97316", "#FFFFFF", "#7DD3FC", "#F472B6"];
    type P = { x: number; y: number; vx: number; vy: number; life: number; max: number; c: string };
    const parts: P[] = [];
    const burst = () => {
      const w = window.innerWidth, h = window.innerHeight;
      const x = w * (0.15 + Math.random() * 0.7), y = h * (0.12 + Math.random() * 0.35);
      const c = COLORS[Math.floor(Math.random() * COLORS.length)];
      const n = 60 + Math.floor(Math.random() * 30);
      for (let i = 0; i < n; i++) {
        const a = (Math.PI * 2 * i) / n, sp = 2 + Math.random() * 3.5;
        parts.push({ x, y, vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, life: 0, max: 55 + Math.random() * 30, c });
      }
    };
    const DURATION = 4500;
    const t0 = performance.now();
    let last = 0, raf = 0;
    const tick = (ts: number) => {
      const el = ts - t0;
      if (el < DURATION - 1200 && ts - last > 380) { burst(); last = ts; }
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      for (let i = parts.length - 1; i >= 0; i--) {
        const p = parts[i];
        p.life++; p.x += p.vx; p.y += p.vy; p.vx *= 0.975; p.vy = p.vy * 0.975 + 0.045;
        const alpha = 1 - p.life / p.max;
        if (alpha <= 0) { parts.splice(i, 1); continue; }
        ctx.globalAlpha = alpha;
        ctx.fillStyle = p.c;
        ctx.beginPath(); ctx.arc(p.x, p.y, 2.2, 0, Math.PI * 2); ctx.fill();
      }
      ctx.globalAlpha = 1;
      if (el < DURATION || parts.length) raf = requestAnimationFrame(tick);
      else setShow(false);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); window.removeEventListener("resize", resize); };
  }, [show]);

  if (!show) return null;
  return <canvas ref={ref} aria-hidden className="pointer-events-none fixed inset-0 z-[60]" />;
}
