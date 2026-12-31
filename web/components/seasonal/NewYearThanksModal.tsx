"use client";

/**
 * Popup único de Año Nuevo 2027 para estudiantes y profes (Gelfis 2026-12-31).
 * `audience` cambia el texto: a los profes solo se les agradece su trabajo
 * y se les desea un gran 2027; no se les pide reseña (Gelfis 2026-12-31).
 *
 * Paso 1 · agradecimiento + deseos para 2027.
 * Paso 2 · reseña opcional: estrellas (academia y profe), texto y/o
 *          audio grabado en el navegador (máx. 2 min).
 * Paso 3 · gracias.
 *
 * NewYearThanksLoader decide si mostrarlo (GET /api/me/ny2027) y lo
 * marca como visto en cuanto aparece, así sale una sola vez.
 * En /admin/ano-nuevo se monta con `preview` para aprobarlo: allí no se
 * marca nada y la reseña se guarda como prueba (is_test).
 */
import { useCallback, useEffect, useRef, useState } from "react";

const MAX_SECONDS = 120;

export type NyAudience = "student" | "teacher";

type LoaderData = { audience: NyAudience; firstName: string; teacherName: string | null };

export function NewYearThanksLoader() {
  const [data, setData] = useState<LoaderData | null>(null);
  useEffect(() => {
    let cancelled = false;
    fetch("/api/me/ny2027", { cache: "no-store" })
      .then(r => (r.ok ? r.json() : null))
      .then(j => {
        if (cancelled || !j?.show) return;
        setData({
          audience: j.audience === "teacher" ? "teacher" : "student",
          firstName: j.firstName ?? "",
          teacherName: j.teacherName ?? null,
        });
        fetch("/api/me/ny2027", { method: "POST" }).catch(() => {});
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);
  if (!data) return null;
  return <NewYearThanksModal {...data} onClose={() => setData(null)} />;
}

type Step = "thanks" | "review" | "done";

export function NewYearThanksModal({
  audience = "student",
  firstName,
  teacherName,
  onClose,
  preview = false,
}: {
  audience?: NyAudience;
  firstName: string;
  teacherName: string | null;
  onClose: () => void;
  preview?: boolean;
}) {
  const isTeacher = audience === "teacher";
  const [step, setStep] = useState<Step>("thanks");
  const closeRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    closeRef.current?.focus();
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  const name = firstName ? `, ${firstName}` : "";

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-[#0B1424]/70 backdrop-blur-sm p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="ny-thanks-title"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="ny-modal relative w-full sm:max-w-lg max-h-[92vh] overflow-y-auto rounded-t-3xl sm:rounded-3xl text-white shadow-2xl">
        <div aria-hidden className="ny-stars pointer-events-none absolute inset-0" />
        <div aria-hidden className="ny-sparkles pointer-events-none absolute inset-x-0 top-0 h-40" />

        <button
          ref={closeRef}
          type="button"
          onClick={onClose}
          className="absolute right-3 top-3 z-10 rounded-full p-2 text-white/70 hover:bg-white/10 hover:text-white focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#F5C451]"
          aria-label="Cerrar"
        >
          ✕
        </button>

        <div className="relative px-6 pb-7 pt-8 sm:px-9 sm:pt-10">
          {step === "thanks" && (
            <div className="ny-fade-in">
              <p className="text-xs font-semibold uppercase tracking-[0.22em] text-[#F5C451]/90">Aprender-Aleman.de</p>
              <div className="ny-year mt-2 select-none" aria-hidden>2027</div>
              <h2 id="ny-thanks-title" className="mt-1 text-2xl sm:text-3xl font-semibold leading-tight text-balance" style={{ fontFamily: "var(--font-display), Georgia, serif" }}>
                ¡Feliz Año Nuevo{name}! 🥂
              </h2>
              {isTeacher ? (
                <div className="mt-4 space-y-3 text-[15px] leading-relaxed text-white/85">
                  <p>
                    Gracias por tu dedicación en cada clase de este año. Contigo, nuestros estudiantes avanzan,
                    ganan confianza y se atreven a hablar alemán. Es un orgullo tenerte en el equipo.
                  </p>
                  <p>
                    Te deseamos un 2027 lleno de éxitos y de alumnos felices, y que cumplas todas tus metas, dentro y
                    fuera del aula. <span className="whitespace-nowrap">¡Vamos por más! 🚀</span>
                  </p>
                </div>
              ) : (
                <div className="mt-4 space-y-3 text-[15px] leading-relaxed text-white/85">
                  <p>
                    Gracias por confiar en nosotros tu formación de alemán. Cada clase, cada ejercicio y cada palabra
                    nueva de este año son mérito tuyo, y nos llena de orgullo acompañarte en el camino.
                  </p>
                  <p>
                    Te deseamos un 2027 lleno de éxitos: que cumplas todas tus metas, con el alemán y con todo lo que te
                    propongas. <span className="whitespace-nowrap">¡Vamos por ese nivel! 🚀</span>
                  </p>
                </div>
              )}
              <p className="mt-4 text-sm font-medium text-[#FFE08A]">
                {isTeacher ? "— Gelfis y todo el equipo de Aprender-Aleman.de" : "— Todo el equipo de Aprender-Aleman.de"}
              </p>

              {isTeacher ? (
                <div className="mt-6 flex justify-end">
                  <button type="button" onClick={onClose} className="ny-cta rounded-xl px-6 py-2.5 text-sm font-semibold">
                    ¡Feliz 2027! 🎉
                  </button>
                </div>
              ) : (
                <div className="mt-6 rounded-2xl border border-[#F5C451]/30 bg-white/[0.06] p-4">
                  <p className="text-sm text-white/85">
                    ¿Nos cuentas cómo ha sido tu experiencia con nosotros{teacherName ? ` y con ${teacherName}` : ""}?
                    Puedes escribirla o grabar un audio. Nos ayuda muchísimo.
                  </p>
                  <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                    <button type="button" onClick={onClose} className="rounded-xl px-4 py-2.5 text-sm font-medium text-white/75 hover:bg-white/10 hover:text-white">
                      Ahora no
                    </button>
                    <button type="button" onClick={() => setStep("review")} className="ny-cta rounded-xl px-5 py-2.5 text-sm font-semibold">
                      ✍️ Dejar mi reseña
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {step === "review" && (
            <ReviewForm
              teacherName={teacherName}
              preview={preview}
              onBack={() => setStep("thanks")}
              onDone={() => setStep("done")}
            />
          )}

          {step === "done" && (
            <div className="ny-fade-in py-6 text-center">
              <div className="text-5xl" aria-hidden>💛</div>
              <h2 id="ny-thanks-title" className="mt-4 text-2xl font-semibold" style={{ fontFamily: "var(--font-display), Georgia, serif" }}>
                ¡Gracias{name}!
              </h2>
              <p className="mx-auto mt-3 max-w-sm text-[15px] leading-relaxed text-white/85">
                Tu opinión nos ayuda a mejorar y a que más personas se animen a aprender alemán. ¡Nos vemos en clase en 2027!
              </p>
              {preview && <p className="mt-3 text-xs text-[#FFE08A]">Vista previa: la reseña se guardó como prueba.</p>}
              <button type="button" onClick={onClose} className="ny-cta mt-6 rounded-xl px-6 py-2.5 text-sm font-semibold">
                Cerrar
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function Stars({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  const [hover, setHover] = useState(0);
  const shown = hover || value;
  return (
    <fieldset>
      <legend className="text-sm font-medium text-white/90">{label}</legend>
      <div className="mt-1.5 flex gap-1" onMouseLeave={() => setHover(0)}>
        {[1, 2, 3, 4, 5].map(n => (
          <button
            key={n}
            type="button"
            onClick={() => onChange(n === value ? 0 : n)}
            onMouseEnter={() => setHover(n)}
            aria-label={`${n} de 5 estrellas`}
            aria-pressed={n <= value}
            className={`text-3xl leading-none transition-transform hover:scale-110 focus-visible:outline focus-visible:outline-2 focus-visible:outline-[#F5C451] rounded ${n <= shown ? "text-[#F5C451]" : "text-white/25"}`}
          >
            ★
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function ReviewForm({
  teacherName, preview, onBack, onDone,
}: {
  teacherName: string | null; preview: boolean; onBack: () => void; onDone: () => void;
}) {
  const [ratingAcademy, setRatingAcademy] = useState(0);
  const [ratingTeacher, setRatingTeacher] = useState(0);
  const [comment, setComment] = useState("");
  const [consent, setConsent] = useState(false);
  const [audio, setAudio] = useState<{ blob: Blob; url: string; seconds: number } | null>(null);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const empty = !ratingAcademy && !ratingTeacher && !comment.trim() && !audio;

  async function submit() {
    if (empty || sending) return;
    setSending(true); setError(null);
    const fd = new FormData();
    if (ratingAcademy) fd.set("rating_academy", String(ratingAcademy));
    if (ratingTeacher) fd.set("rating_teacher", String(ratingTeacher));
    if (comment.trim()) fd.set("comment", comment.trim());
    if (consent) fd.set("consent", "1");
    if (preview) fd.set("preview", "1");
    if (audio) {
      const ext = audio.blob.type.includes("mp4") ? "m4a" : audio.blob.type.includes("ogg") ? "ogg" : "webm";
      fd.set("audio", audio.blob, `resena.${ext}`);
      fd.set("audio_seconds", String(audio.seconds));
    }
    try {
      const r = await fetch("/api/me/ny2027/review", { method: "POST", body: fd });
      if (r.ok) { onDone(); return; }
      const j = await r.json().catch(() => ({}));
      setError(
        j.error === "already_sent" ? "Ya nos enviaste tu reseña. ¡Gracias!" :
        j.error === "audio_too_big" ? "El audio es demasiado largo. Graba uno de máximo 2 minutos." :
        "No se pudo enviar. Revisa tu conexión e inténtalo de nuevo.",
      );
    } catch {
      setError("No se pudo enviar. Revisa tu conexión e inténtalo de nuevo.");
    } finally {
      setSending(false);
    }
  }

  return (
    <div className="ny-fade-in">
      <h2 id="ny-thanks-title" className="pr-8 text-2xl font-semibold leading-tight" style={{ fontFamily: "var(--font-display), Georgia, serif" }}>
        Tu experiencia hasta ahora
      </h2>
      <p className="mt-2 text-sm text-white/75">Responde lo que quieras: con estrellas, por escrito o con un audio.</p>

      <div className={`mt-5 grid gap-4 ${teacherName ? "sm:grid-cols-2" : ""}`}>
        <Stars label="Aprender-Aleman.de" value={ratingAcademy} onChange={setRatingAcademy} />
        {teacherName && <Stars label={`Tu profe, ${teacherName}`} value={ratingTeacher} onChange={setRatingTeacher} />}
      </div>

      <label className="mt-5 block">
        <span className="text-sm font-medium text-white/90">Cuéntanos con tus palabras</span>
        <textarea
          value={comment}
          onChange={e => setComment(e.target.value)}
          rows={4}
          maxLength={4000}
          placeholder="¿Qué te ha gustado? ¿Qué has logrado? ¿Qué podríamos mejorar?"
          className="mt-1.5 w-full resize-y rounded-xl border border-white/15 bg-white/[0.07] px-3.5 py-3 text-[15px] text-white placeholder:text-white/40 focus:border-[#F5C451]/70 focus:outline-none focus:ring-2 focus:ring-[#F5C451]/30"
        />
      </label>

      <AudioRecorder value={audio} onChange={setAudio} />

      <label className="mt-5 flex items-start gap-2.5 text-sm text-white/80">
        <input
          type="checkbox"
          checked={consent}
          onChange={e => setConsent(e.target.checked)}
          className="mt-0.5 h-4 w-4 rounded border-white/40 bg-transparent accent-[#F5C451]"
        />
        <span>Pueden compartir mi reseña en la web y las redes de Aprender-Aleman.de.</span>
      </label>

      {error && <p role="alert" className="mt-4 rounded-lg bg-red-500/15 px-3 py-2 text-sm text-red-100">{error}</p>}

      <div className="mt-6 flex flex-col-reverse gap-2 sm:flex-row sm:justify-between">
        <button type="button" onClick={onBack} className="rounded-xl px-4 py-2.5 text-sm font-medium text-white/75 hover:bg-white/10 hover:text-white">
          ← Volver
        </button>
        <button
          type="button"
          onClick={submit}
          disabled={empty || sending}
          className="ny-cta rounded-xl px-6 py-2.5 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50"
        >
          {sending ? "Enviando…" : "Enviar reseña"}
        </button>
      </div>
    </div>
  );
}

function pickMime(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  for (const m of ["audio/webm;codecs=opus", "audio/webm", "audio/mp4", "audio/ogg;codecs=opus"]) {
    if (MediaRecorder.isTypeSupported?.(m)) return m;
  }
  return undefined;
}

const mmss = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;

function AudioRecorder({
  value, onChange,
}: {
  value: { blob: Blob; url: string; seconds: number } | null;
  onChange: (v: { blob: Blob; url: string; seconds: number } | null) => void;
}) {
  const [state, setState] = useState<"idle" | "recording" | "error">("idle");
  const [elapsed, setElapsed] = useState(0);
  const [errMsg, setErrMsg] = useState("");
  const recRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const startRef = useRef(0);

  const cleanup = useCallback(() => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    streamRef.current?.getTracks().forEach(t => t.stop());
    streamRef.current = null;
  }, []);

  useEffect(() => () => {
    if (recRef.current?.state === "recording") recRef.current.stop();
    cleanup();
  }, [cleanup]);
  useEffect(() => () => { if (value) URL.revokeObjectURL(value.url); }, [value]);

  const stop = useCallback(() => {
    if (recRef.current?.state === "recording") recRef.current.stop();
  }, []);

  async function start() {
    setErrMsg("");
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setState("error"); setErrMsg("Tu navegador no permite grabar audio. Puedes escribir tu reseña.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const mime = pickMime();
      const rec = mime ? new MediaRecorder(stream, { mimeType: mime }) : new MediaRecorder(stream);
      const chunks: BlobPart[] = [];
      rec.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      rec.onstop = () => {
        const seconds = Math.max(1, Math.round((Date.now() - startRef.current) / 1000));
        const blob = new Blob(chunks, { type: (rec.mimeType || mime || "audio/webm").split(";")[0] });
        cleanup();
        setState("idle");
        if (blob.size > 0) onChange({ blob, url: URL.createObjectURL(blob), seconds: Math.min(seconds, MAX_SECONDS) });
      };
      recRef.current = rec;
      startRef.current = Date.now();
      setElapsed(0);
      rec.start(1000);
      setState("recording");
      timerRef.current = setInterval(() => {
        const s = Math.floor((Date.now() - startRef.current) / 1000);
        setElapsed(s);
        if (s >= MAX_SECONDS) stop();
      }, 250);
    } catch {
      cleanup();
      setState("error");
      setErrMsg("No pudimos usar el micrófono. Revisa el permiso del navegador o escribe tu reseña.");
    }
  }

  return (
    <div className="mt-5 rounded-2xl border border-white/15 bg-white/[0.05] p-4">
      <p className="text-sm font-medium text-white/90">¿Prefieres contarlo con tu voz?</p>

      {value && state !== "recording" ? (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <audio controls src={value.url} className="h-10 max-w-full flex-1" />
          <span className="text-xs tabular-nums text-white/60">{mmss(value.seconds)}</span>
          <button type="button" onClick={() => onChange(null)} className="rounded-lg px-3 py-1.5 text-sm text-white/75 hover:bg-white/10 hover:text-white">
            Borrar y grabar otro
          </button>
        </div>
      ) : state === "recording" ? (
        <div className="mt-3 flex items-center gap-3">
          <span className="ny-rec-dot h-3 w-3 rounded-full bg-red-500" aria-hidden />
          <span className="font-mono text-sm tabular-nums">{mmss(elapsed)} / {mmss(MAX_SECONDS)}</span>
          <span className="sr-only" aria-live="polite">Grabando</span>
          <button type="button" onClick={stop} className="ml-auto rounded-xl bg-white px-4 py-2 text-sm font-semibold text-[#14213A] hover:bg-white/90">
            ■ Detener
          </button>
        </div>
      ) : (
        <div className="mt-3">
          <button type="button" onClick={start} className="inline-flex items-center gap-2 rounded-xl border border-[#F5C451]/50 px-4 py-2 text-sm font-semibold text-[#FFE08A] hover:bg-[#F5C451]/10">
            🎙️ Grabar un audio
          </button>
          <span className="ml-3 text-xs text-white/55">Máximo 2 minutos</span>
          {state === "error" && <p className="mt-2 text-sm text-red-200">{errMsg}</p>}
        </div>
      )}
    </div>
  );
}
