"use client";

import { useSearchParams } from "next/navigation";

import Link from "next/link";
import { Suspense, useCallback, useEffect, useRef, useState } from "react";

type ChatListItem = {
  id:                   string;
  type:                 "direct" | "group";
  title:                string;
  last_message_at:      string | null;
  last_message_preview: string | null;
  unread_count:         number;
  other_user_ids?:      string[];
  read_only?:           boolean;
  is_club?:             boolean;
};

type Colleague = {
  user_id: string;
  name:    string;
  chat_id: string | null;
};

type Message = {
  id:           string;
  chat_id:      string;
  author_id:    string;
  author_name:  string | null;
  author_email: string;
  content:      string;
  attachments:  Array<{ url: string; name: string; size?: number; content_type?: string }>;
  sent_at:      string;
  deleted:      boolean;
};

type Props = {
  currentUserId:   string;
  currentUserName: string;
  /**
   * true cuando se renderiza dentro de un panel de rol (/profesor/chats,
   * /estudiante/chats): altura contenida + borde redondeado en vez de
   * ocupar el viewport completo.
   */
  embedded?: boolean;
  /**
   * Chat del equipo de ventas (closers/setters, Gelfis 2026-11-27): todos
   * sus contactos son "colegas" (Gelfis + closers + setters), así que se
   * abre directo en esa lista y sin la pestaña "Estudiantes".
   */
  teamMode?: boolean;
};

/**
 * Two-panel chat UI. Left: conversations list, sorted by last_message_at.
 * Right: active conversation with message list + composer. Polls the
 * active chat every 4s for new messages (we'll swap to Supabase Realtime
 * once we expose the anon key to the browser — for now polling is simpler
 * and avoids a bigger security review).
 */
/** Lee ?chat=<id> de la URL y lo selecciona (abrir conversación desde contactos). */
function UrlChatSelector({ onSelect }: { onSelect: (id: string) => void }) {
  const sp = useSearchParams();
  const wanted = sp?.get("chat") ?? null;
  useEffect(() => { if (wanted) onSelect(wanted); }, [wanted, onSelect]);
  return null;
}

export function ChatShell({ currentUserId, currentUserName: _currentUserName, embedded = false, teamMode = false }: Props) {
  const [chats,       setChats]       = useState<ChatListItem[]>([]);
  const [colleagues,  setColleagues]  = useState<Colleague[]>([]);
  const [activeId,    setActiveId]    = useState<string | null>(null);
  const [loading,     setLoading]     = useState(true);
  const [tab,         setTab]         = useState<"students" | "colleagues">(teamMode ? "colleagues" : "students");

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/chat");
      const data = await res.json();
      setChats(data.chats ?? []);
      if (data.colleagues?.length) setColleagues(data.colleagues);
    } catch { /* offline */ }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 15_000);
    return () => clearInterval(t);
  }, [load]);

  const selectFromUrl = useCallback((id: string) => { setActiveId(id); void load(); }, [load]);

  const hasColleagues = colleagues.length > 0;
  const colleagueUserIds = new Set(colleagues.map(c => c.user_id));

  const studentChats = hasColleagues
    ? chats.filter(c => c.is_club || !(c.other_user_ids ?? []).some(uid => colleagueUserIds.has(uid)))
    : chats;
  const colleagueChats = hasColleagues
    ? chats.filter(c => !c.is_club && (c.other_user_ids ?? []).some(uid => colleagueUserIds.has(uid)))
    : [];

  const visibleChats = tab === "colleagues" ? colleagueChats : studentChats;
  const active = chats.find(c => c.id === activeId) ?? null;

  const startColleagueChat = async (colleagueUserId: string) => {
    try {
      const res = await fetch("/api/chat/start-colleague", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ colleague_user_id: colleagueUserId }),
      });
      const data = await res.json();
      if (data.chat_id) {
        setTab("colleagues");
        setActiveId(data.chat_id);
        void load();
      }
    } catch { /* ignore */ }
  };

  return (
    // Móvil: UN panel a la vez (lista O conversación, con botón ← volver).
    // Antes se apilaban ambos dentro de la altura fija con overflow-hidden
    // y el historial quedaba cortado sin poder hacer scroll (reporte
    // Gelfis 2026-10-11).
    <main className={`grid grid-cols-1 md:grid-cols-[320px_1fr] bg-slate-50 dark:bg-slate-950
      ${embedded
        ? "h-[calc(100vh-10rem)] min-h-[420px] rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden"
        : "h-[calc(100vh-3.5rem)]"}`}>
      <Suspense fallback={null}><UrlChatSelector onSelect={selectFromUrl} /></Suspense>
      {/* Conversations list */}
      <aside className={`border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-y-auto min-h-0
        ${activeId ? "hidden md:block" : ""}`}>
        <header className="px-4 py-4 border-b border-slate-200 dark:border-slate-800 sticky top-0 bg-white dark:bg-slate-900 z-10">
          {teamMode ? (
            <>
              <h1 className="text-lg font-bold text-slate-900 dark:text-slate-50">Equipo</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {colleagues.length} contacto{colleagues.length === 1 ? "" : "s"} de la academia
              </p>
            </>
          ) : hasColleagues ? (
            <div className="flex gap-1 rounded-lg bg-slate-100 dark:bg-slate-800 p-0.5">
              <button
                type="button"
                onClick={() => setTab("students")}
                className={`flex-1 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors
                  ${tab === "students"
                    ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-50 shadow-sm"
                    : "text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"}`}
              >
                Estudiantes
              </button>
              <button
                type="button"
                onClick={() => setTab("colleagues")}
                className={`flex-1 rounded-md px-3 py-1.5 text-xs font-semibold transition-colors
                  ${tab === "colleagues"
                    ? "bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-50 shadow-sm"
                    : "text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-200"}`}
              >
                Colegas
              </button>
            </div>
          ) : (
            <>
              <h1 className="text-lg font-bold text-slate-900 dark:text-slate-50">Conversaciones</h1>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {chats.length} {chats.length === 1 ? "conversación" : "conversaciones"}
              </p>
            </>
          )}
        </header>

        {tab === "colleagues" && hasColleagues && (
          <ul>
            {colleagues.map(col => {
              const existingChat = colleagueChats.find(c =>
                (c.other_user_ids ?? []).includes(col.user_id)
              );
              return (
                <li key={col.user_id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (existingChat) {
                        setActiveId(existingChat.id);
                      } else {
                        void startColleagueChat(col.user_id);
                      }
                    }}
                    className={`block w-full text-left px-4 py-3 border-b border-slate-100 dark:border-slate-800 transition-colors
                      ${activeId && existingChat?.id === activeId
                        ? "bg-brand-50 dark:bg-brand-500/10"
                        : "hover:bg-slate-50 dark:hover:bg-slate-800/60"}`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-slate-900 dark:text-slate-50 truncate">
                        {col.name}
                      </span>
                      {existingChat ? (
                        existingChat.unread_count > 0 && (
                          <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-500 px-1.5 text-[11px] font-bold text-white">
                            {existingChat.unread_count}
                          </span>
                        )
                      ) : (
                        <span className="text-[10px] uppercase tracking-wider text-brand-600 dark:text-brand-400">Nuevo</span>
                      )}
                    </div>
                    {existingChat?.last_message_preview && (
                      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                        {existingChat.last_message_preview}
                      </div>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {tab === "students" && (
          <ul>
            {loading && <li className="p-4 text-sm text-slate-500">Cargando…</li>}
            {!loading && visibleChats.length === 0 && (
              <li className="p-6 text-sm text-slate-500 dark:text-slate-400">
                Cuando te asignen una clase, se abrirá automáticamente un chat con tu profesor o grupo.
              </li>
            )}
            {visibleChats.map(c => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => setActiveId(c.id)}
                  className={`block w-full text-left px-4 py-3 border-b border-slate-100 dark:border-slate-800 transition-colors
                    ${activeId === c.id
                      ? "bg-brand-50 dark:bg-brand-500/10"
                      : "hover:bg-slate-50 dark:hover:bg-slate-800/60"}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-slate-900 dark:text-slate-50 truncate">
                          {c.title}
                        </span>
                        {c.type === "group" && (
                          <span className="text-[10px] uppercase tracking-wider text-brand-600 dark:text-brand-400">Grupo</span>
                        )}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400 truncate">
                        {c.last_message_preview ?? <em className="italic">Sin mensajes aún</em>}
                      </div>
                    </div>
                    {c.unread_count > 0 && (
                      <span className="inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-brand-500 px-1.5 text-[11px] font-bold text-white">
                        {c.unread_count}
                      </span>
                    )}
                  </div>
                </button>
              </li>
            ))}
          </ul>
        )}
      </aside>

      {/* Active conversation */}
      <section className={`flex-col min-w-0 min-h-0 ${active ? "flex" : "hidden md:flex"}`}>
        {active ? (
          <ActiveChat
            key={active.id}
            chat={active}
            currentUserId={currentUserId}
            onChange={(updatedChats) => setChats(updatedChats)}
            chats={chats}
            onBack={() => setActiveId(null)}
          />
        ) : (
          <EmptyActive />
        )}
      </section>
    </main>
  );
}

function EmptyActive() {
  return (
    <div className="flex-1 flex items-center justify-center text-center px-6">
      <div>
        <div className="text-5xl" aria-hidden>💬</div>
        <p className="mt-3 text-slate-500 dark:text-slate-400 text-sm">
          Selecciona una conversación para ver los mensajes.
        </p>
        <Link
          href="/"
          className="mt-4 inline-block text-xs text-brand-600 dark:text-brand-400 hover:underline"
        >
          ← Volver
        </Link>
      </div>
    </div>
  );
}

function ActiveChat({ chat, currentUserId, chats, onChange, onBack }: {
  chat:          ChatListItem;
  currentUserId: string;
  chats:         ChatListItem[];
  onChange:      (c: ChatListItem[]) => void;
  onBack:        () => void;
}) {
  const [messages, setMessages] = useState<Message[]>([]);
  const [loading,  setLoading]  = useState(true);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  // Auto-scroll SOLO si el usuario está abajo (o en la carga inicial).
  // Antes, cada mensaje nuevo del polling te arrastraba al final aunque
  // estuvieras leyendo el historial arriba.
  const nearBottomRef = useRef(true);
  const didInitialScrollRef = useRef(false);

  const load = async () => {
    try {
      const res = await fetch(`/api/chat/${chat.id}/messages`);
      const data = await res.json();
      setMessages(data.messages ?? []);
    } catch { /* ignore */ }
    finally { setLoading(false); }
  };

  useEffect(() => {
    setLoading(true);
    load();
    // Mark read on open.
    fetch(`/api/chat/${chat.id}/read`, { method: "POST" }).then(() => {
      // Zero the unread badge locally.
      onChange(chats.map(c => c.id === chat.id ? { ...c, unread_count: 0 } : c));
    }).catch(() => null);

    // Poll for new messages every 4s while this chat is active.
    const t = setInterval(load, 4_000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat.id]);

  // Auto-scroll to bottom on new messages — pero respetando al lector:
  // si está repasando el historial (lejos del final), no lo movemos.
  useEffect(() => {
    const el = scrollRef.current;
    if (!el || messages.length === 0) return;
    if (!didInitialScrollRef.current || nearBottomRef.current) {
      el.scrollTop = el.scrollHeight;
      didInitialScrollRef.current = true;
    }
  }, [messages.length]);

  // Legacy plain-text sender kept for backward compat; now unused — Composer
  // handles sending via its own internal fetch.
  const _unusedSend = async (text: string) => {
    const t = text.trim();
    if (!t) return;
    try {
      const res = await fetch(`/api/chat/${chat.id}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: t }),
      });
      if (res.ok) {
        await load();
      }
    } catch { /* ignore */ }
  };
  void _unusedSend;   // keep reference so the type-checker doesn't complain

  return (
    <div className="flex flex-col h-full min-h-0">
      <header className="px-3 sm:px-6 py-3 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          className="md:hidden shrink-0 rounded-lg p-1.5 text-slate-500 hover:text-brand-600 dark:text-slate-400 dark:hover:text-brand-400"
          aria-label="Volver a conversaciones"
        >
          ←
        </button>
        <div className="min-w-0">
          <h2 className="text-sm font-bold text-slate-900 dark:text-slate-50 truncate">{chat.title}</h2>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {chat.is_club ? "Club de conversación · todos los que se apuntaron a este sábado" : chat.type === "group" ? "Chat de grupo" : "Conversación directa"}
          </p>
        </div>
      </header>

      <div
        ref={scrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          nearBottomRef.current = el.scrollHeight - el.scrollTop - el.clientHeight < 120;
        }}
        className="flex-1 min-h-0 overflow-y-auto px-4 sm:px-6 py-4 space-y-2 bg-slate-50 dark:bg-slate-950">
        {loading && <p className="text-sm text-slate-500">Cargando mensajes…</p>}
        {!loading && messages.length === 0 && (
          <p className="text-sm text-slate-500 dark:text-slate-400 text-center py-10">
            Aún no hay mensajes. Envía el primero 👋
          </p>
        )}
        {messages.map((m, i) => (
          <div key={m.id}>
            {/* Separador de fecha entre mensajes de días distintos
                (Gelfis 2026-11-10: solo se veía la hora, no la fecha). */}
            {(i === 0 || dayKey(messages[i - 1].sent_at) !== dayKey(m.sent_at)) && (
              <div className="flex items-center justify-center py-2">
                <span className="rounded-full bg-slate-200/80 dark:bg-slate-800 px-3 py-1 text-[11px] font-medium text-slate-600 dark:text-slate-300">
                  {formatDayLabel(m.sent_at)}
                </span>
              </div>
            )}
            <MessageBubble
              message={m}
              mine={m.author_id === currentUserId}
              showAuthor={chat.type === "group" && (i === 0 || messages[i - 1].author_id !== m.author_id)}
            />
          </div>
        ))}
      </div>

      {chat.read_only ? (
        <div className="border-t border-slate-200 dark:border-slate-800 px-4 py-3 text-center text-xs text-slate-500 dark:text-slate-400">
          Este chat del Club ya cerró. Puedes leerlo, pero ya no se pueden enviar mensajes.
        </div>
      ) : (
        <Composer chatId={chat.id} onSent={() => void load()} />
      )}
    </div>
  );
}

const EMOJI_GROUPS: Array<{ label: string; emojis: string[] }> = [
  { label: "Caras", emojis: ["😀","😃","😄","😁","😆","😅","😂","🤣","😊","🙂","😉","😍","🥰","😘","😎","🤓","🤔","🤗","😌","😴","😮","🥲","😬","🙃","😢","😭","😤","😡","🥳","🤩","😇","🫡"] },
  { label: "Gestos", emojis: ["👍","👎","👏","🙌","🙏","💪","👋","🤝","✌️","🤞","👌","☝️","👀","🫶","✋","🤙"] },
  { label: "Corazones", emojis: ["❤️","🧡","💛","💚","💙","💜","🤍","💯"] },
  { label: "Clase", emojis: ["📚","📖","✏️","📝","🎓","🗣️","🎧","💻","📅","⏰","✅","❌","⭐","🔥","🎉","🎁","☕","🍺","🥨","🇩🇪","🇦🇹","🇨🇭","🇪🇸","🌎"] },
];

function Composer({ chatId, onSent }: { chatId: string; onSent: () => void }) {
  const [text,      setText]      = useState("");
  const [attaching, setAttaching] = useState(false);
  const [sending,   setSending]   = useState(false);
  const [pending,   setPending]   = useState<Array<{
    url: string; name: string; size: number; content_type: string;
  }>>([]);

  // ── Cuadro de texto que crece con el contenido (hasta ~10 líneas) ──
  const taRef = useRef<HTMLTextAreaElement | null>(null);
  useEffect(() => {
    const el = taRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = Math.min(el.scrollHeight, 240) + "px";
  }, [text]);

  // ── Selector de emojis: inserta en la posición del cursor ──
  const [emojiOpen, setEmojiOpen] = useState(false);
  const emojiRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (!emojiOpen) return;
    const onDown = (e: MouseEvent) => {
      if (emojiRef.current && !emojiRef.current.contains(e.target as Node)) setEmojiOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setEmojiOpen(false); };
    document.addEventListener("mousedown", onDown);
    document.addEventListener("keydown", onKey);
    return () => { document.removeEventListener("mousedown", onDown); document.removeEventListener("keydown", onKey); };
  }, [emojiOpen]);
  const insertEmoji = (emoji: string) => {
    const el = taRef.current;
    const start = el?.selectionStart ?? text.length;
    const end   = el?.selectionEnd ?? text.length;
    const next  = text.slice(0, start) + emoji + text.slice(end);
    setText(next);
    requestAnimationFrame(() => {
      if (!el) return;
      el.focus();
      const pos = start + emoji.length;
      el.setSelectionRange(pos, pos);
    });
  };

  // ── Corrector gramatical es/de automático (LanguageTool vía /api/chat/grammar) ──
  type GMatch = { offset: number; length: number; message: string; short: string; replacement: string | null; rule: string; category: string };
  const [gram, setGram] = useState<{ language: string | null; matches: GMatch[]; checkedText: string } | null>(null);
  const [checking, setChecking] = useState(false);
  useEffect(() => {
    const t = text.trim();
    if (t.length < 3) { setGram(null); return; }
    const h = setTimeout(async () => {
      setChecking(true);
      try {
        const res = await fetch("/api/chat/grammar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) });
        const data = await res.json() as { language: string | null; matches: GMatch[] };
        setGram({ language: data.language, matches: data.matches ?? [], checkedText: text });
      } catch { /* sin corrector: no bloquea el envío */ }
      finally { setChecking(false); }
    }, 1200);
    return () => clearTimeout(h);
  }, [text]);

  const applyMatches = (which: GMatch[]) => {
    if (!gram || gram.checkedText !== text) return;
    // Aplicar de atrás hacia delante para que los offsets sigan válidos.
    let out = text;
    for (const m of [...which].filter(m => m.replacement != null).sort((a, b) => b.offset - a.offset)) {
      out = out.slice(0, m.offset) + m.replacement + out.slice(m.offset + m.length);
    }
    setText(out);
    setGram(null);
  };
  const fixable = (gram?.matches ?? []).filter(m => m.replacement != null);
  const gramVisible = gram && gram.checkedText === text && gram.matches.length > 0;

  const [uploadInfo, setUploadInfo] = useState<string | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Subida directa del navegador a Storage (sin pasar por Vercel, que
  // corta a 4,5 MB): URL firmada → PUT con progreso → registro.
  const putWithProgress = (url: string, file: File, onProgress: (pct: number) => void, contentType?: string) =>
    new Promise<void>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("PUT", url);
      xhr.setRequestHeader("Content-Type", contentType || file.type || "application/octet-stream");
      xhr.setRequestHeader("x-upsert", "false");
      xhr.upload.onprogress = (ev) => { if (ev.lengthComputable) onProgress(Math.round((ev.loaded / ev.total) * 100)); };
      xhr.onload = () => (xhr.status >= 200 && xhr.status < 300) ? resolve() : reject(new Error(`storage ${xhr.status}: ${xhr.responseText.slice(0, 120)}`));
      xhr.onerror = () => reject(new Error("red: no se pudo conectar con el almacenamiento"));
      xhr.send(file);
    });

  type PendingAtt = { url: string; name: string; size: number; content_type: string };

  /** Sube un archivo (URL firmada → PUT → registro). null si falla (deja el error en pantalla). */
  const uploadOne = async (f: File, label: string): Promise<PendingAtt | null> => {
    const type = (f.type || "application/octet-stream").split(";")[0];
    setUploadInfo(`Preparando ${label}…`);
    const start = await fetch("/api/chat/upload-url", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: f.name, type, size: f.size }),
    });
    const sd = await start.json().catch(() => ({}));
    if (!start.ok || !sd.signedUrl) { setUploadError(sd.message ?? `No se pudo preparar la subida de ${f.name}.`); return null; }
    try {
      await putWithProgress(sd.signedUrl, f, (pct) => setUploadInfo(`Subiendo ${label}… ${pct}%`), type);
    } catch (e) {
      setUploadError(`Error subiendo ${f.name}: ${e instanceof Error ? e.message : "desconocido"}`);
      return null;
    }
    const done = await fetch("/api/chat/upload-url", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ done: sd.path, name: sd.name, type, size: f.size }),
    });
    const dd = await done.json().catch(() => ({}));
    if (!done.ok || !dd.url) { setUploadError(`Subido pero no se pudo registrar ${f.name}.`); return null; }
    return { url: dd.url, name: dd.name, size: dd.size, content_type: dd.content_type };
  };

  const uploadFiles = async (files: FileList) => {
    setAttaching(true);
    setUploadError(null);
    try {
      for (let i = 0; i < files.length; i++) {
        const f = files[i];
        const label = files.length > 1 ? `${f.name} (${i + 1}/${files.length})` : f.name;
        const att = await uploadOne(f, label);
        if (att) setPending(prev => [...prev, att]);
      }
    } finally { setAttaching(false); setUploadInfo(null); }
  };

  // ── Notas de voz (2026-12-16): graba en el navegador y se envía sola ──
  const [rec, setRec] = useState<{ startedAt: number } | null>(null);
  const [recSecs, setRecSecs] = useState(0);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const cancelRef = useRef(false);
  const MAX_VOICE_SECS = 5 * 60;

  useEffect(() => {
    if (!rec) return;
    const h = setInterval(() => {
      const secs = Math.floor((Date.now() - rec.startedAt) / 1000);
      setRecSecs(secs);
      if (secs >= MAX_VOICE_SECS) recorderRef.current?.stop();
    }, 250);
    return () => clearInterval(h);
  }, [rec, MAX_VOICE_SECS]);

  // Si se cambia de chat a mitad de una grabación, se descarta.
  useEffect(() => () => { cancelRef.current = true; recorderRef.current?.stop(); }, [chatId]);

  const sendVoice = async (blob: Blob, secs: number, mime: string) => {
    setAttaching(true);
    setUploadError(null);
    try {
      const ext = mime.includes("mp4") ? "m4a" : mime.includes("ogg") ? "ogg" : "webm";
      const dur = `${Math.floor(secs / 60)}:${String(secs % 60).padStart(2, "0")}`;
      const file = new File([blob], `Nota de voz ${dur}.${ext}`, { type: mime.split(";")[0] });
      const att = await uploadOne(file, "nota de voz");
      if (!att) return;
      const res = await fetch(`/api/chat/${chatId}/messages`, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: "", attachments: [{ ...att, name: `Nota de voz (${dur})` }] }),
      });
      if (res.ok) onSent(); else setUploadError("No se pudo enviar la nota de voz.");
    } finally { setAttaching(false); setUploadInfo(null); }
  };

  const startVoice = async () => {
    setUploadError(null);
    if (typeof MediaRecorder === "undefined" || !navigator.mediaDevices?.getUserMedia) {
      setUploadError("Tu navegador no permite grabar audio. Prueba con Chrome, Edge o Safari actualizados.");
      return;
    }
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    } catch (e) {
      const denied = e instanceof DOMException && e.name === "NotAllowedError";
      setUploadError(denied
        ? "No tenemos permiso para usar el micrófono. Actívalo en el candado 🔒 junto a la dirección de la página y vuelve a intentarlo."
        : "No encontramos un micrófono disponible.");
      return;
    }
    const mime = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"]
      .find(t => MediaRecorder.isTypeSupported(t)) ?? "";
    const mr = mime ? new MediaRecorder(stream, { mimeType: mime, audioBitsPerSecond: 32000 }) : new MediaRecorder(stream);
    chunksRef.current = [];
    cancelRef.current = false;
    const startedAt = Date.now();
    mr.ondataavailable = (ev) => { if (ev.data.size > 0) chunksRef.current.push(ev.data); };
    mr.onstop = () => {
      stream.getTracks().forEach(t => t.stop());
      recorderRef.current = null;
      setRec(null);
      setRecSecs(0);
      const secs = Math.max(1, Math.round((Date.now() - startedAt) / 1000));
      if (cancelRef.current || chunksRef.current.length === 0) return;
      const type = mr.mimeType || mime || "audio/webm";
      void sendVoice(new Blob(chunksRef.current, { type }), Math.min(secs, MAX_VOICE_SECS), type);
    };
    recorderRef.current = mr;
    mr.start(1000);
    setRecSecs(0);
    setRec({ startedAt });
  };

  const stopVoice = (cancel: boolean) => {
    cancelRef.current = cancel;
    recorderRef.current?.stop();
  };

  const send = async () => {
    const t = text.trim();
    if ((!t && pending.length === 0) || sending) return;
    setSending(true);
    try {
      const res = await fetch(`/api/chat/${chatId}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ content: t, attachments: pending }),
      });
      if (res.ok) {
        setText("");
        setPending([]);
        onSent();
      }
    } finally { setSending(false); }
  };

  return (
    <div className="px-3 sm:px-4 py-3 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
      {pending.length > 0 && (
        <div className="mb-2 flex flex-wrap gap-2">
          {pending.map((p, i) => (
            <span
              key={i}
              className="inline-flex items-center gap-1.5 rounded-full bg-slate-100 dark:bg-slate-800 px-2.5 py-1 text-xs text-slate-700 dark:text-slate-300"
            >
              📎 {p.name}
              <button
                type="button"
                onClick={() => setPending(pending.filter((_, idx) => idx !== i))}
                className="text-slate-400 hover:text-red-500"
                aria-label={`Quitar ${p.name}`}
              >
                ✕
              </button>
            </span>
          ))}
        </div>
      )}
      {rec ? (
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => stopVoice(true)}
            className="inline-flex items-center justify-center h-10 w-10 shrink-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-500 hover:text-red-600"
            aria-label="Descartar nota de voz"
            title="Descartar"
          >
            🗑️
          </button>
          <div className="flex-1 flex items-center gap-2 rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-3 h-10 text-sm text-red-700 dark:text-red-300">
            <span className="h-2.5 w-2.5 rounded-full bg-red-600 animate-pulse" aria-hidden />
            <span className="font-semibold tabular-nums">{Math.floor(recSecs / 60)}:{String(recSecs % 60).padStart(2, "0")}</span>
            <span className="truncate">Grabando nota de voz…</span>
          </div>
          <button type="button" onClick={() => stopVoice(false)} className="btn-primary text-sm shrink-0">
            Enviar
          </button>
        </div>
      ) : (
      <div className="flex items-end gap-2">
        <label className="inline-flex items-center justify-center h-10 w-10 shrink-0 cursor-pointer rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700">
          <span aria-hidden>📎</span>
          <input
            type="file"
            className="hidden"
            multiple
            onChange={(e) => {
              if (e.target.files) void uploadFiles(e.target.files);
              e.target.value = "";
            }}
            disabled={attaching}
          />
        </label>
        <div ref={emojiRef} className="relative shrink-0">
          <button
            type="button"
            onClick={() => setEmojiOpen(o => !o)}
            className="inline-flex items-center justify-center h-10 w-10 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 text-lg hover:bg-slate-50 dark:hover:bg-slate-700"
            aria-label="Insertar emoji"
            aria-expanded={emojiOpen}
            title="Emojis"
          >
            🙂
          </button>
          {emojiOpen && (
            <div
              role="dialog"
              aria-label="Emojis"
              className="absolute bottom-12 left-0 z-30 w-72 max-w-[calc(100vw-2rem)] max-h-72 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-2 shadow-lg"
            >
              {EMOJI_GROUPS.map(g => (
                <div key={g.label} className="mb-1.5 last:mb-0">
                  <div className="px-1 pb-1 text-[11px] font-semibold uppercase tracking-wide text-slate-400">{g.label}</div>
                  <div className="grid grid-cols-8 gap-0.5">
                    {g.emojis.map(e => (
                      <button
                        key={e}
                        type="button"
                        onMouseDown={(ev) => ev.preventDefault()}
                        onClick={() => insertEmoji(e)}
                        className="h-8 w-8 rounded-lg text-xl leading-none hover:bg-slate-100 dark:hover:bg-slate-800"
                        aria-label={`Insertar ${e}`}
                      >
                        {e}
                      </button>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
        <textarea
          ref={taRef}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.shiftKey) {
              e.preventDefault();
              void send();
            }
          }}
          placeholder={attaching ? (uploadInfo ?? "Subiendo…") : "Escribe un mensaje… (Shift+Enter: salto de línea)"}
          rows={1}
          spellCheck
          lang={gram?.language?.startsWith("de") ? "de" : "es"}
          className="flex-1 resize-none rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 px-3 py-2 text-sm leading-relaxed text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-brand-500/40 max-h-60 overflow-y-auto"
        />
        {!text.trim() && pending.length === 0 ? (
          <button
            type="button"
            onClick={() => void startVoice()}
            disabled={attaching || sending}
            className="inline-flex items-center justify-center h-10 w-10 shrink-0 rounded-xl bg-brand-500 text-white hover:bg-brand-600 disabled:opacity-50"
            aria-label="Grabar nota de voz"
            title="Grabar nota de voz"
          >
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
              <rect x="9" y="3" width="6" height="11" rx="3" />
              <path d="M5 11a7 7 0 0 0 14 0M12 18v3" />
            </svg>
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void send()}
            disabled={sending || attaching || (!text.trim() && pending.length === 0)}
            className="btn-primary text-sm shrink-0"
          >
            {sending ? "…" : "Enviar"}
          </button>
        )}
      </div>
      )}
      {uploadError && (
        <div className="mt-2 flex items-start justify-between gap-2 rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 px-3 py-2 text-xs text-red-700 dark:text-red-300">
          <span>{uploadError}</span>
          <button type="button" onClick={() => setUploadError(null)} className="shrink-0 underline">cerrar</button>
        </div>
      )}
      {(gramVisible || checking) && (
        <div className="mt-2 text-xs">
          {checking && !gramVisible && <span className="text-slate-400">Revisando ortografía y gramática…</span>}
          {gramVisible && (
            <div className="rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 px-3 py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-amber-800 dark:text-amber-300">
                  {gram!.matches.length} sugerencia{gram!.matches.length === 1 ? "" : "s"} ({gram!.language?.startsWith("de") ? "alemán" : "español"})
                </span>
                {fixable.length > 0 && (
                  <button type="button" onClick={() => applyMatches(fixable)} className="rounded-md bg-amber-600 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-amber-700">
                    Corregir todo ({fixable.length})
                  </button>
                )}
              </div>
              <ul className="mt-1 space-y-0.5 max-h-24 overflow-y-auto">
                {gram!.matches.slice(0, 8).map((m, i) => (
                  <li key={i} className="flex items-center justify-between gap-2 text-amber-900/90 dark:text-amber-200/90">
                    <span className="truncate">
                      <span className="line-through opacity-70">{text.slice(m.offset, m.offset + m.length)}</span>
                      {m.replacement != null && <> → <strong>{m.replacement}</strong></>}
                      <span className="opacity-70"> · {m.short || m.message}</span>
                    </span>
                    {m.replacement != null && (
                      <button type="button" onClick={() => applyMatches([m])} className="shrink-0 text-[11px] underline hover:no-underline">Aplicar</button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function MessageBubble({ message, mine, showAuthor }: {
  message: Message; mine: boolean; showAuthor: boolean;
}) {
  if (message.deleted) {
    return (
      <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
        <span className="text-xs italic text-slate-400 dark:text-slate-500 px-3 py-1.5">
          (Mensaje eliminado)
        </span>
      </div>
    );
  }
  return (
    <div className={`flex ${mine ? "justify-end" : "justify-start"}`}>
      {/* La burbuja se alinea a la derecha, pero el TEXTO siempre va a la
          izquierda: con text-right las líneas largas se apilaban contra el
          borde y costaba leerlas (Gelfis 2026-10-13). Solo la hora queda a
          la derecha. */}
      <div className={`max-w-[80%] ${mine ? "flex flex-col items-end" : ""}`}>
        {showAuthor && !mine && (
          <div className="text-[10px] font-semibold text-slate-500 dark:text-slate-400 mb-0.5 px-3">
            {message.author_name ?? message.author_email}
          </div>
        )}
        <div className={`inline-block px-3 py-2 rounded-2xl text-sm whitespace-pre-wrap break-words text-left
          ${mine
            ? "bg-brand-500 text-white"
            : "bg-white dark:bg-slate-800 text-slate-800 dark:text-slate-100 border border-slate-200 dark:border-slate-700"}`}
        >
          <Linkify text={message.content} mine={mine} />
          {message.attachments.length > 0 && (
            <div className={`mt-2 space-y-1 text-xs ${mine ? "text-white/90" : "text-slate-600 dark:text-slate-300"}`}>
              {/* Siempre vía /api/chat/attachment (re-firma al vuelo) — las
                  URLs guardadas caducan a los 7 días (caso Sabine 2026-10-27). */}
              {message.attachments.map((a, i) => {
                const fresh = `/api/chat/attachment?m=${message.id}&i=${i}`;
                if ((a.content_type ?? "").startsWith("video/")) {
                  return <video key={`m${i}`} src={fresh} controls preload="metadata" className="mt-1 max-h-72 w-full max-w-sm rounded-lg bg-black" />;
                }
                if ((a.content_type ?? "").startsWith("audio/")) {
                  return (
                    <div key={`m${i}`} className="mt-1">
                      <div className="mb-1 font-medium">🎤 {a.name}</div>
                      <VoicePlayer src={fresh} />
                    </div>
                  );
                }
                if ((a.content_type ?? "").startsWith("image/")) {
                  return <a key={`m${i}`} href={fresh} target="_blank" rel="noopener noreferrer"><img src={fresh} alt={a.name} className="mt-1 max-h-72 max-w-sm rounded-lg object-contain" /></a>;
                }
                return null;
              })}
              {message.attachments.map((a, i) => (a.content_type ?? "").startsWith("audio/") ? null : (
                <a
                  key={i}
                  href={`/api/chat/attachment?m=${message.id}&i=${i}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="block underline underline-offset-2 hover:opacity-80"
                >
                  📎 {a.name}
                </a>
              ))}
            </div>
          )}
        </div>
        <div className={`text-[10px] text-slate-400 dark:text-slate-500 mt-0.5 px-1 ${mine ? "text-right" : ""}`}>
          {formatTime(message.sent_at)}
        </div>
      </div>
    </div>
  );
}

function formatTime(iso: string): string {
  return new Date(iso).toLocaleTimeString("es-ES", {
    hour: "2-digit", minute: "2-digit",
    timeZone: "Europe/Berlin",
  });
}

/** Día (YYYY-MM-DD) en hora alemana, para agrupar mensajes por fecha. */
function dayKey(iso: string): string {
  return new Date(iso).toLocaleDateString("en-CA", { timeZone: "Europe/Berlin" });
}

/** "Hoy", "Ayer" o "viernes, 7 de noviembre" (con año si no es el actual). */
function formatDayLabel(iso: string): string {
  const key = dayKey(iso);
  const now = new Date();
  if (key === dayKey(now.toISOString())) return "Hoy";
  if (key === dayKey(new Date(now.getTime() - 86_400_000).toISOString())) return "Ayer";
  const d = new Date(iso);
  const sameYear = key.slice(0, 4) === dayKey(now.toISOString()).slice(0, 4);
  const label = d.toLocaleDateString("es-ES", {
    weekday: "long", day: "numeric", month: "long",
    ...(sameYear ? {} : { year: "numeric" }),
    timeZone: "Europe/Berlin",
  });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

/**
 * Convierte URLs y correos del texto en enlaces clicables (Gelfis
 * 2026-10-13: los enlaces salían como texto plano). Abre en pestaña nueva
 * con rel seguro; el resto del texto se mantiene tal cual.
 */
const LINK_RE = /((?:https?:\/\/|www\.)[^\s<>"']+[^\s<>"'.,;:!?)\]]|[\w.+-]+@[\w-]+\.[\w.-]+)/gi;
function Linkify({ text, mine }: { text: string; mine: boolean }) {
  const parts = text.split(LINK_RE);
  return (
    <>
      {parts.map((part, i) => {
        if (i % 2 === 0) return <span key={i}>{part}</span>;
        const isMail = part.includes("@") && !/^(https?:\/\/|www\.)/i.test(part);
        const href = isMail ? `mailto:${part}` : part.startsWith("www.") ? `https://${part}` : part;
        return (
          <a
            key={i}
            href={href}
            target={isMail ? undefined : "_blank"}
            rel="noopener noreferrer"
            className={`underline underline-offset-2 break-all ${mine ? "text-white hover:text-white/80" : "text-brand-600 dark:text-brand-400 hover:opacity-80"}`}
          >
            {part}
          </a>
        );
      })}
    </>
  );
}

/**
 * Reproductor de notas de voz. Chrome graba WebM sin duración en la
 * cabecera (sale "0:00" y no se puede adelantar): al cargar se salta al
 * final para que el navegador la calcule y se vuelve al inicio.
 */
const VOICE_RATES = [1, 1.5, 2] as const;

function VoicePlayer({ src }: { src: string }) {
  const ref = useRef<HTMLAudioElement | null>(null);
  const [rate, setRate] = useState<number>(() => {
    if (typeof window === "undefined") return 1;
    const v = Number(window.localStorage.getItem("chat_voice_rate"));
    return (VOICE_RATES as readonly number[]).includes(v) ? v : 1;
  });
  useEffect(() => { if (ref.current) ref.current.playbackRate = rate; }, [rate]);
  const onMeta = () => {
    const a = ref.current;
    if (!a) return;
    a.playbackRate = rate;
    if (Number.isFinite(a.duration)) return;
    const reset = () => { a.removeEventListener("timeupdate", reset); a.currentTime = 0; };
    a.addEventListener("timeupdate", reset);
    a.currentTime = 1e101;
  };
  const cycle = () => {
    const next = VOICE_RATES[(VOICE_RATES.indexOf(rate as typeof VOICE_RATES[number]) + 1) % VOICE_RATES.length];
    setRate(next);
    try { window.localStorage.setItem("chat_voice_rate", String(next)); } catch { /* sin almacenamiento */ }
  };
  return (
    <div className="flex items-center gap-1.5">
      <audio
        ref={ref}
        src={src}
        controls
        preload="metadata"
        onLoadedMetadata={onMeta}
        onPlay={() => { if (ref.current) ref.current.playbackRate = rate; }}
        className="w-64 max-w-full"
      />
      <button
        type="button"
        onClick={cycle}
        className="shrink-0 rounded-full bg-slate-200/80 dark:bg-slate-700 px-2 py-1 text-xs font-semibold tabular-nums text-slate-700 dark:text-slate-200 hover:bg-slate-300 dark:hover:bg-slate-600"
        aria-label={`Velocidad de reproducción: ${rate}x. Pulsa para cambiarla`}
        title="Cambiar velocidad"
      >
        {String(rate).replace(".", ",")}×
      </button>
    </div>
  );
}
