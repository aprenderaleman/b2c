import { supabaseAdmin } from "./supabase";

export type RecordingStatus = "processing" | "ready" | "failed" | "deleted";

export type RecordingRow = {
  id:                string;
  class_id:          string;
  file_url:          string | null;
  file_size_bytes:   number | null;
  duration_seconds:  number | null;
  status:            RecordingStatus;
  error:             string | null;
  downloadable:      boolean;
  created_at:        string;
  processed_at:      string | null;
};

export async function getRecordingById(id: string): Promise<RecordingRow | null> {
  const sb = supabaseAdmin();
  const { data, error } = await sb
    .from("recordings")
    .select("id, class_id, file_url, file_size_bytes, duration_seconds, status, error, downloadable, created_at, processed_at")
    .eq("id", id)
    .maybeSingle();
  if (error) throw error;
  return (data as RecordingRow | null) ?? null;
}

export async function getRecordingsForClass(classId: string): Promise<RecordingRow[]> {
  const sb = supabaseAdmin();
  const { data, error } = await sb
    .from("recordings")
    .select("id, class_id, file_url, file_size_bytes, duration_seconds, status, error, downloadable, created_at, processed_at")
    .eq("class_id", classId)
    .neq("status", "deleted")              // purgadas por retención 90d
    .order("created_at", { ascending: false });
  if (error) return [];
  return (data ?? []) as RecordingRow[];
}

/**
 * "Recordings the student has access to" — every recording attached to a
 * class where they appeared in class_participants.
 */
export async function getStudentRecordings(
  studentId: string,
  opts?: {
    /** Bono de Acción Rápida (Gelfis 2026-11-26): incluir la grabación de
     *  SU clase de prueba como primera grabación ("desde tu clase de
     *  prueba en adelante"). Pasar students.trial_class_id solo cuando
     *  recordings_enabled=true. */
    includeTrialClassId?: string | null;
  },
): Promise<
  Array<RecordingRow & { class_title: string; scheduled_at: string }>
> {
  const sb = supabaseAdmin();
  // Excluimos trials por defensa — las clases de prueba son confidenciales
  // (solo profe asignado + superadmin las ven). En la práctica un alumno
  // no debería estar nunca en class_participants de un trial (esos son leads),
  // pero el filtro garantiza que no se cuele nada.
  const { data, error } = await sb
    .from("class_participants")
    .select(`
      class:classes!inner(
        id, title, scheduled_at, is_trial,
        recordings(
          id, file_url, status, duration_seconds, downloadable, created_at, processed_at, error
        )
      )
    `)
    .eq("student_id", studentId)
    .eq("class.is_trial", false);
  if (error) return [];

  type Raw = {
    class: Record<string, unknown> | Record<string, unknown>[];
  };
  const out: Array<RecordingRow & { class_title: string; scheduled_at: string }> = [];
  for (const r of (data ?? []) as Raw[]) {
    const c = Array.isArray(r.class) ? r.class[0] : r.class;
    if (!c) continue;
    const recs = (c.recordings as Record<string, unknown>[] | undefined) ?? [];
    for (const rec of recs) {
      if (rec.status === "deleted") continue;   // purgadas por retención 90d
      out.push({
        id:               rec.id as string,
        class_id:         c.id as string,
        file_url:         (rec.file_url as string | null) ?? null,
        file_size_bytes:  null,
        duration_seconds: (rec.duration_seconds as number | null) ?? null,
        status:           (rec.status as RecordingStatus) ?? "processing",
        error:            (rec.error as string | null) ?? null,
        downloadable:     Boolean(rec.downloadable),
        created_at:       rec.created_at as string,
        processed_at:     (rec.processed_at as string | null) ?? null,
        class_title:      c.title as string,
        scheduled_at:     c.scheduled_at as string,
      });
    }
  }
  // Su clase de prueba (bono): va por classes directo — el lead no está
  // en class_participants.
  if (opts?.includeTrialClassId) {
    const { data: tc } = await sb
      .from("classes")
      .select("id, title, scheduled_at, recordings(id, file_url, status, duration_seconds, downloadable, created_at, processed_at, error)")
      .eq("id", opts.includeTrialClassId)
      .maybeSingle();
    const c = tc as { id: string; title: string | null; scheduled_at: string; recordings?: Record<string, unknown>[] } | null;
    for (const rec of (c?.recordings ?? [])) {
      if (rec.status === "deleted") continue;
      out.push({
        id:               rec.id as string,
        class_id:         c!.id,
        file_url:         (rec.file_url as string | null) ?? null,
        file_size_bytes:  null,
        duration_seconds: (rec.duration_seconds as number | null) ?? null,
        status:           (rec.status as RecordingStatus) ?? "processing",
        error:            (rec.error as string | null) ?? null,
        downloadable:     Boolean(rec.downloadable),
        created_at:       rec.created_at as string,
        processed_at:     (rec.processed_at as string | null) ?? null,
        class_title:      c!.title ?? "Tu clase de prueba",
        scheduled_at:     c!.scheduled_at,
      });
    }
  }

  // Sort newest first.
  out.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return out;
}

/**
 * "Recordings the teacher has access to" — every recording of a class
 * they taught (classes.teacher_id == teacherId). Same shape as
 * getStudentRecordings so the two pages can render with one component
 * if we ever DRY them up. `is_trial` se incluye para que la página
 * pueda separar trials de regulares (solo el profe que las dió las ve).
 */
export async function getTeacherRecordings(teacherId: string): Promise<
  Array<RecordingRow & { class_title: string; scheduled_at: string; is_trial: boolean }>
> {
  const sb = supabaseAdmin();
  const { data, error } = await sb
    .from("classes")
    .select(`
      id, title, scheduled_at, is_trial,
      recordings(
        id, file_url, status, duration_seconds, downloadable, created_at, processed_at, error
      )
    `)
    .eq("teacher_id", teacherId);
  if (error) return [];

  type Raw = {
    id: string; title: string; scheduled_at: string; is_trial: boolean;
    recordings: Record<string, unknown>[] | undefined;
  };
  const out: Array<RecordingRow & { class_title: string; scheduled_at: string; is_trial: boolean }> = [];
  for (const c of (data ?? []) as Raw[]) {
    const recs = c.recordings ?? [];
    for (const rec of recs) {
      if (rec.status === "deleted") continue;   // purgadas por retención 90d
      out.push({
        id:               rec.id as string,
        class_id:         c.id,
        file_url:         (rec.file_url as string | null) ?? null,
        file_size_bytes:  null,
        duration_seconds: (rec.duration_seconds as number | null) ?? null,
        status:           (rec.status as RecordingStatus) ?? "processing",
        error:            (rec.error as string | null) ?? null,
        downloadable:     Boolean(rec.downloadable),
        created_at:       rec.created_at as string,
        processed_at:     (rec.processed_at as string | null) ?? null,
        class_title:      c.title,
        scheduled_at:     c.scheduled_at,
        is_trial:         Boolean(c.is_trial),
      });
    }
  }
  out.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return out;
}

/**
 * Trial recordings from OTHER teachers (not superadmin) in the last 2 weeks
 * — for the lead teacher to review onboarding quality.
 * Excludes coaching sessions (superadmin-only).
 */
export type LeadTeacherResult = {
  recordings: Array<RecordingRow & { class_title: string; scheduled_at: string; is_trial: boolean; teacher_name: string }>;
  teacherNames: string[];
};

export async function getLeadTeacherRecordings(myTeacherId: string): Promise<LeadTeacherResult> {
  const sb = supabaseAdmin();

  const { data: teachers } = await sb
    .from("teachers")
    .select("id, users!inner(full_name, role, active)")
    .neq("id", myTeacherId)
    .eq("active", true)
    .eq("users.active", true);

  const ALLOWED_NAMES = ["sabine", "simon", "veronica", "sina", "nefi", "myriam"];  // nefi: Gelfis 2026-12-09 · myriam: 2026-12-16
  const otherTeacherIds = ((teachers ?? []) as Array<{
    id: string; users: { full_name: string; role: string } | Array<{ full_name: string; role: string }> | null;
  }>)
    .filter(t => {
      const u = Array.isArray(t.users) ? t.users[0] : t.users;
      if (!u || u.role === "superadmin") return false;
      const lower = (u.full_name ?? "").toLowerCase();
      return ALLOWED_NAMES.some(n => lower.includes(n));
    });

  const teacherNameMap = new Map<string, string>();
  for (const t of otherTeacherIds) {
    const u = Array.isArray(t.users) ? t.users[0] : t.users;
    teacherNameMap.set(t.id, u?.full_name ?? "Profesor");
  }

  const allTeacherNames = [...teacherNameMap.values()].sort();
  if (otherTeacherIds.length === 0) return { recordings: [], teacherNames: allTeacherNames };

  const twoWeeksAgo = new Date(Date.now() - 14 * 24 * 60 * 60 * 1000).toISOString();

  const { data, error } = await sb
    .from("classes")
    .select(`
      id, title, scheduled_at, is_trial, teacher_id,
      recordings(
        id, file_url, status, duration_seconds, downloadable, created_at, processed_at, error
      )
    `)
    .in("teacher_id", otherTeacherIds.map(t => t.id))
    .eq("is_trial", true)
    .gte("scheduled_at", twoWeeksAgo)
    .or("is_coaching.eq.false,is_coaching.is.null");
  if (error) return { recordings: [], teacherNames: allTeacherNames };

  type Raw = {
    id: string; title: string; scheduled_at: string; is_trial: boolean; teacher_id: string;
    recordings: Record<string, unknown>[] | undefined;
  };
  const MIN_DURATION = 30 * 60; // 30 minutes
  const out: Array<RecordingRow & { class_title: string; scheduled_at: string; is_trial: boolean; teacher_name: string }> = [];
  for (const c of (data ?? []) as Raw[]) {
    const recs = c.recordings ?? [];
    for (const rec of recs) {
      if (rec.status === "deleted") continue;
      const dur = (rec.duration_seconds as number | null) ?? 0;
      if (dur < MIN_DURATION) continue;
      out.push({
        id:               rec.id as string,
        class_id:         c.id,
        file_url:         (rec.file_url as string | null) ?? null,
        file_size_bytes:  null,
        duration_seconds: dur,
        status:           (rec.status as RecordingStatus) ?? "processing",
        error:            (rec.error as string | null) ?? null,
        downloadable:     Boolean(rec.downloadable),
        created_at:       rec.created_at as string,
        processed_at:     (rec.processed_at as string | null) ?? null,
        class_title:      c.title,
        scheduled_at:     c.scheduled_at,
        is_trial:         Boolean(c.is_trial),
        teacher_name:     teacherNameMap.get(c.teacher_id) ?? "Profesor",
      });
    }
  }
  out.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return { recordings: out, teacherNames: allTeacherNames };
}

export type CloserRecordingRow = RecordingRow & {
  class_title: string;
  scheduled_at: string;
  lead_name: string | null;
  /** sesion = Sesión de Plan del propio closer · trial = clase de prueba de un lead suyo */
  kind: "sesion" | "trial";
};

/**
 * Grabaciones visibles para el closer: sus Sesiones de Plan y, desde el
 * 2026-11-27 (Gelfis), las clases de prueba de SUS leads asignados —
 * así escucha exactamente qué se habló antes de la llamada de cierre.
 */
export async function getCloserRecordings(closerUserId: string): Promise<CloserRecordingRow[]> {
  const sb = supabaseAdmin();
  const SELECT_SESION = `
      id, title, scheduled_at,
      lead:leads(name),
      recordings(
        id, file_url, status, duration_seconds, downloadable, created_at, processed_at, error
      )
    `;
  const SELECT_TRIAL = `
      id, title, scheduled_at,
      leads!inner(name, closer_id),
      recordings(
        id, file_url, status, duration_seconds, downloadable, created_at, processed_at, error
      )
    `;
  const [sesionRes, trialRes] = await Promise.all([
    sb.from("classes").select(SELECT_SESION)
      .eq("sesion_closer_id", closerUserId)
      .is("deleted_at", null),
    sb.from("classes").select(SELECT_TRIAL)
      .eq("is_trial", true)
      .eq("leads.closer_id", closerUserId)
      .is("deleted_at", null),
  ]);

  type Raw = {
    id: string; title: string; scheduled_at: string;
    lead?: { name: string | null } | Array<{ name: string | null }> | null;
    leads?: { name: string | null } | Array<{ name: string | null }> | null;
    recordings: Record<string, unknown>[] | undefined;
  };
  const out: CloserRecordingRow[] = [];
  const push = (rows: Raw[], kind: "sesion" | "trial") => {
    for (const c of rows) {
      const recs = c.recordings ?? [];
      const leadRaw = c.lead ?? c.leads ?? null;
      const leadFlat = Array.isArray(leadRaw) ? leadRaw[0] : leadRaw;
      for (const rec of recs) {
        if (rec.status === "deleted") continue;   // purgadas por retención
        out.push({
          id:               rec.id as string,
          class_id:         c.id,
          file_url:         (rec.file_url as string | null) ?? null,
          file_size_bytes:  null,
          duration_seconds: (rec.duration_seconds as number | null) ?? null,
          status:           (rec.status as RecordingStatus) ?? "processing",
          error:            (rec.error as string | null) ?? null,
          downloadable:     Boolean(rec.downloadable),
          created_at:       rec.created_at as string,
          processed_at:     (rec.processed_at as string | null) ?? null,
          class_title:      c.title,
          scheduled_at:     c.scheduled_at,
          lead_name:        leadFlat?.name ?? null,
          kind,
        });
      }
    }
  };
  push((sesionRes.data ?? []) as Raw[], "sesion");
  push((trialRes.data ?? []) as Raw[], "trial");
  out.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return out;
}

export function formatDurationHms(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = seconds % 60;
  return h > 0
    ? `${h}:${m.toString().padStart(2,"0")}:${s.toString().padStart(2,"0")}`
    : `${m}:${s.toString().padStart(2,"0")}`;
}

export function formatBytes(bytes: number | null): string {
  if (bytes === null || bytes === undefined) return "—";
  const mb = bytes / (1024 * 1024);
  if (mb < 1024) return `${mb.toFixed(1)} MB`;
  return `${(mb / 1024).toFixed(2)} GB`;
}
