"use client";

import { useEffect, useRef, useState } from "react";
import { signIn } from "next-auth/react";

/** Consume el token de un solo uso y deja al alumno en el aula del Club. */
export function ClubEntrar({ token, classId }: { token: string; classId: string | null }) {
  const [failed, setFailed] = useState(false);
  const started = useRef(false);

  useEffect(() => {
    if (started.current) return; // StrictMode monta dos veces en dev
    started.current = true;
    if (!token || !classId) { setFailed(true); return; }
    (async () => {
      const res = await signIn("club-sso", { token, redirect: false });
      if (res?.error || !res?.ok) { setFailed(true); return; }
      window.location.replace(`/aula/${classId}`);
    })().catch(() => setFailed(true));
  }, [token, classId]);

  return (
    <main className="min-h-screen flex items-center justify-center bg-[#FAF4EA] px-6">
      <div className="max-w-sm text-center">
        {!failed ? (
          <>
            <div className="mx-auto h-10 w-10 rounded-full border-4 border-[#F4A261] border-t-transparent animate-spin" aria-hidden />
            <p className="mt-4 text-base font-semibold text-[#1B2B45]">Entrando a tu clase del Club…</p>
          </>
        ) : (
          <>
            <p className="text-lg font-semibold text-[#1B2B45]">Este enlace ya no es válido</p>
            <p className="mt-2 text-sm text-[#6B6458]">
              Los enlaces de acceso caducan en pocos segundos. Vuelve a SCHULE y pulsa
              otra vez «Entrar a la clase», o entra con tu correo y contraseña.
            </p>
            <a
              href={classId ? `/login?callbackUrl=${encodeURIComponent(`/aula/${classId}`)}` : "/login"}
              className="mt-5 inline-flex rounded-full bg-[#F4A261] px-5 py-2.5 text-sm font-semibold text-[#1A1D29]"
            >
              Iniciar sesión
            </a>
          </>
        )}
      </div>
    </main>
  );
}
