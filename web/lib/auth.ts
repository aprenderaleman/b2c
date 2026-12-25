import NextAuth from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { CredentialsSignin } from "next-auth";
import bcrypt from "bcryptjs";
import { authConfig } from "./auth.config";
import { supabaseAdmin } from "./supabase";
import { checkRateLimit } from "./rate-limit";
import { consumeClubSsoToken } from "./club-schule";

// Full config — this file is Node-only (bcrypt + supabase). Do NOT import
// from middleware.

type Role = "superadmin" | "admin" | "teacher" | "student" | "closer" | "setter";

/**
 * Login bloqueado por el limitador de intentos. Antes devolvíamos null y
 * el usuario veía "Credenciales incorrectas" aunque la contraseña fuese
 * correcta (caso Tatiane 2026-10-30: 4 resets seguidos y nunca pudo
 * entrar). Con un código propio la UI puede decir "espera unos minutos".
 */
export class RateLimitedSignin extends CredentialsSignin {
  code = "rate_limited";
}

type UserRow = {
  id: string;
  email: string;
  password_hash: string;
  role: Role;
  full_name: string | null;
  active: boolean;
};

/**
 * Resolve a login attempt against the canonical `users` table (created in
 * migration 004). If the table doesn't exist yet OR the caller's email
 * isn't found there, we fall back to the legacy ADMIN_EMAIL/ADMIN_PASSWORD_HASH
 * env pair so Gelfis never gets locked out during the LMS migration window.
 *
 * Returns a minimal session user, or null if auth fails.
 */
async function verifyCredentials(
  email: string,
  password: string,
): Promise<null | {
  id: string;
  email: string;
  name: string | null;
  role: Role;
}> {
  // 1) Canonical path: look the user up in `users`.
  try {
    const sb = supabaseAdmin();
    const { data, error } = await sb
      .from("users")
      .select("id, email, password_hash, role, full_name, active")
      .eq("email", email)
      .maybeSingle();

    if (!error && data) {
      const row = data as UserRow;
      if (!row.active) return null;
      const ok = await bcrypt.compare(password, row.password_hash);
      if (!ok) return null;

      // Fire-and-forget update of last_login_at (don't block the return).
      sb.from("users")
        .update({ last_login_at: new Date().toISOString() })
        .eq("id", row.id)
        .then(() => { /* noop */ });

      return {
        id:    row.id,
        email: row.email,
        name:  row.full_name,
        role:  row.role,
      };
    }
    // If we got an error other than "table doesn't exist", bail out (don't
    // silently fall back). The legacy fallback is ONLY for the migration
    // window where `users` doesn't exist yet.
    if (error && !isMissingTableError(error)) {
      console.error("users lookup failed:", error.message);
      return null;
    }
  } catch (e) {
    // If Supabase env vars aren't set or the client can't connect, fall
    // through to the env-var fallback so local dev still works.
    console.error("users lookup threw:", e);
  }

  // 2) Legacy fallback: single-admin via env vars. Only triggers if the
  //    users table is missing or the email isn't found there.
  const adminEmail = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const adminHash  = process.env.ADMIN_PASSWORD_HASH;
  if (!adminEmail || !adminHash) return null;
  if (email !== adminEmail) return null;
  const ok = await bcrypt.compare(password, adminHash);
  if (!ok) return null;

  return {
    id:    "env-admin",
    email: adminEmail,
    name:  "Gelfis",
    role:  "superadmin",
  };
}

function isMissingTableError(err: { code?: string; message?: string }): boolean {
  // PostgREST returns 42P01 for "relation does not exist"; also match the text
  // in case Supabase maps it differently.
  if (err.code === "42P01") return true;
  return /relation .* does not exist|schema cache/i.test(err.message ?? "");
}

const nextAuth = NextAuth({
  ...authConfig,
  providers: [
    Credentials({
      name: "Academy",
      credentials: {
        email:    { label: "Email",    type: "email" },
        password: { label: "Password", type: "password" },
      },
      authorize: async (creds) => {
        const email = String(creds?.email ?? "").trim().toLowerCase();
        const pw    = String(creds?.password ?? "");
        if (!email || !pw) return null;

        const rl = await checkRateLimit({
          scope: "login",
          key: email,
          max: 8,
          windowMs: 15 * 60_000,
        });
        if (!rl.ok) throw new RateLimitedSignin();

        return verifyCredentials(email, pw);
      },
    }),
    // Acceso directo al aula del Club desde SCHULE (2026-12-12): token de
    // un solo uso (90 s) emitido por /api/internal/club/sso-link. Solo
    // abre cuentas de alumnos creados por SCHULE (lib/club-schule.ts).
    Credentials({
      id: "club-sso",
      name: "Club SSO",
      credentials: { token: { label: "Token", type: "text" } },
      authorize: async (creds) => {
        // Token aleatorio de 256 bits, de un solo uso: no hace falta limitador.
        return consumeClubSsoToken(String(creds?.token ?? ""));
      },
    }),
  ],
  // All callbacks (jwt / session / authorized) live in authConfig so
  // the edge middleware sees the same shape as Node routes do.
});

export const { handlers, signIn, signOut } = nextAuth;

/**
 * Usuarios desactivados fuera YA (Gelfis 2026-12-25, caso Iván): la
 * sesión es un JWT de 30 días y `authorize` solo mira `active` al iniciar
 * sesión, así que quien ya estaba dentro seguía entrando tras la baja.
 * Este wrapper revisa users.active (cache 60 s) y, si está desactivado,
 * devuelve null: para server components y API routes es "sin sesión".
 */
const _activeCache = new Map<string, { v: boolean; ts: number }>();
const ACTIVE_TTL_MS = 60_000;

async function isUserActive(userId: string): Promise<boolean> {
  const hit = _activeCache.get(userId);
  if (hit && Date.now() - hit.ts < ACTIVE_TTL_MS) return hit.v;
  try {
    const { data, error } = await supabaseAdmin()
      .from("users").select("active").eq("id", userId).maybeSingle();
    if (error) return hit?.v ?? true;            // fallo de DB: no expulsar a nadie
    const v = Boolean((data as { active?: boolean } | null)?.active);
    _activeCache.set(userId, { v, ts: Date.now() });
    return v;
  } catch {
    return hit?.v ?? true;
  }
}

export async function auth() {
  const session = await nextAuth.auth();
  const id = (session?.user as { id?: string } | undefined)?.id;
  if (session && id && !(await isUserActive(id))) return null;
  return session;
}

