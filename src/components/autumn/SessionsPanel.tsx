// Autumn — SessionsPanel (Wave 5.6).
//
// The library of the sessions OTHER agents wrote on this machine: Claude Code,
// Codex, Pi, Amp and Grok. Every read and every import goes through the
// `api.sessions.*` facade — no HTTP, no invented rows. The states are honest:
// a scan that finds nothing says so, an unimported session has no invented
// messages, and a missing bridge is reported as such.

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  api,
  BridgeError,
  type ImportedSessionEntry,
  type LibraryEntry,
  type PortableSession,
  type SessionDetail,
} from "@/lib/autumn/bridge";
import { useAutumnStore } from "@/lib/autumn/store";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  AlertTriangle,
  BookOpen,
  Check,
  Clock,
  Download,
  FolderOpen,
  Library,
  Loader2,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { cn } from "@/lib/utils";

type Notice = { kind: "ok" | "error" | "warn"; text: string } | null;

/** `sessions.list` has no hits; `sessions.search` does. */
type SessionRow = PortableSession & { hits?: string[] };

type ReadState =
  | { status: "none" }
  | { status: "loading" }
  | { status: "ready"; detail: SessionDetail }
  | { status: "absent" }
  | { status: "error"; message: string };

const errText = (e: unknown): string => (e instanceof Error ? e.message : String(e));
const noBridge = (e: unknown): boolean => e instanceof BridgeError && e.code === "no-bridge";

const fmtTime = (ts: number): string =>
  typeof ts === "number" && ts > 0 ? new Date(ts).toLocaleString() : "unknown";

const fmtSize = (bytes: number): string => {
  if (typeof bytes !== "number" || bytes <= 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
};

function messageText(message: unknown): string {
  const m = message as { role?: unknown; text?: unknown; content?: unknown } | null;
  if (typeof m?.text === "string") return m.text;
  if (typeof m?.content === "string") return m.content;
  if (m && typeof m === "object") {
    try {
      return JSON.stringify(m);
    } catch {
      /* fall through to String */
    }
  }
  return String(message);
}

function messageRole(message: unknown): string {
  const role = (message as { role?: unknown } | null)?.role;
  return typeof role === "string" && role ? role : "message";
}

export function SessionsPanel() {
  const canvasId = useAutumnStore((s) => s.canvasId);
  const [rows, setRows] = useState<SessionRow[]>([]);
  const [pattern, setPattern] = useState("");
  const [applied, setApplied] = useState<string | null>(null);
  const [library, setLibrary] = useState<LibraryEntry[]>([]);
  const [indexError, setIndexError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [imported, setImported] = useState<ImportedSessionEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [read, setRead] = useState<ReadState>({ status: "none" });

  /** The index and the canvas' imported rows — secondary to the listing. */
  const loadIndex = useCallback(async () => {
    const [lib, rows] = await Promise.allSettled([
      api.sessions.library(),
      canvasId ? api.sessions.importedList({ canvasId }) : Promise.resolve<{ sessions: ImportedSessionEntry[] } | null>(null),
    ]);
    if (lib.status === "fulfilled") {
      setLibrary(Array.isArray(lib.value.sessions) ? lib.value.sessions : []);
      setWarnings(Array.isArray(lib.value.warnings) ? lib.value.warnings : []);
      setIndexError(null);
    } else {
      setLibrary([]);
      setWarnings([]);
      setIndexError(
        noBridge(lib.reason)
          ? "No bridge — the session index is unavailable outside Electron."
          : `The session index could not be read: ${errText(lib.reason)}`,
      );
    }
    if (rows.status === "fulfilled" && rows.value) {
      setImported(Array.isArray(rows.value.sessions) ? rows.value.sessions : []);
    } else {
      setImported([]);
    }
  }, [canvasId]);

  /** `null` (or an empty pattern) lists everything; otherwise search hits. */
  const loadSessions = useCallback(async (query: string | null) => {
    setLoading(true);
    setError(null);
    try {
      const found = query ? await api.sessions.search({ pattern: query }) : await api.sessions.list();
      const list: SessionRow[] = Array.isArray(found) ? found : [];
      setRows(list);
      setSelectedId((prev) => (prev && list.some((s) => s.sessionId === prev) ? prev : null));
    } catch (e) {
      setRows([]);
      setSelectedId(null);
      setError(
        noBridge(e)
          ? "No bridge — Autumn runs inside Electron. The local session stores are unavailable here."
          : `Couldn't read the local sessions: ${errText(e)}`,
      );
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadSessions(null);
    void loadIndex();
  }, [loadSessions, loadIndex]);

  const selected = useMemo(
    () => rows.find((s) => s.sessionId === selectedId) ?? null,
    [rows, selectedId],
  );
  const indexed = useMemo(
    () => !!selected && library.some((e) => e.sessionId === selected.sessionId),
    [library, selected],
  );
  /** sessions.read takes a DB id, not the external harness id. */
  const importedId = useMemo(
    () => imported.find((i) => i.externalId === selected?.sessionId)?.id ?? null,
    [imported, selected],
  );

  const loadRead = useCallback(async (sessionId: string) => {
    setRead({ status: "loading" });
    try {
      const detail = await api.sessions.read({ sessionId });
      setRead({ status: "ready", detail });
    } catch (e) {
      setRead({
        status: "error",
        message: noBridge(e)
          ? "No bridge — messages are unavailable outside Electron."
          : errText(e),
      });
    }
  }, []);

  useEffect(() => {
    if (!selected) {
      setRead({ status: "none" });
    } else if (!importedId) {
      setRead({ status: "absent" });
    } else {
      void loadRead(importedId);
    }
  }, [selected?.sessionId, importedId, loadRead]);

  const onSearch = useCallback(() => {
    const query = pattern.trim();
    setApplied(query || null);
    void loadSessions(query || null);
  }, [pattern, loadSessions]);

  const onClear = useCallback(() => {
    setPattern("");
    setApplied(null);
    void loadSessions(null);
  }, [loadSessions]);

  const onScan = useCallback(async () => {
    setBusy("scan");
    setNotice(null);
    try {
      const result = await api.sessions.importLibrary();
      const extra = result.warnings?.length ? ` ${result.warnings[0]}` : "";
      setNotice(
        result.cancelled
          ? { kind: "warn", text: `Scan cancelled — ${result.imported} new of ${result.total} indexed.${extra}` }
          : { kind: "ok", text: `Indexed ${result.imported} new of ${result.total} session(s).${extra}` },
      );
      await Promise.all([loadIndex(), loadSessions(applied)]);
    } catch (e) {
      setNotice({
        kind: "error",
        text: noBridge(e)
          ? "No bridge — scanning needs the Electron facade."
          : `Scan failed: ${errText(e)}`,
      });
    } finally {
      setBusy(null);
    }
  }, [applied, loadIndex, loadSessions]);

  const onImport = useCallback(async (session: SessionRow) => {
    if (!canvasId) {
      setNotice({ kind: "error", text: "Open a canvas before importing a session." });
      return;
    }
    setBusy(`import:${session.sessionId}`);
    setNotice(null);
    try {
      const result = await api.sessions.importSession({
        canvasId,
        externalId: session.sessionId,
        engine: session.harness,
        title: session.title,
      });
      setNotice({
        kind: "ok",
        text: result.imported === false
          ? `Already imported — session ${result.sessionId}.`
          : `Imported into canvas ${canvasId} — session ${result.sessionId}.`,
      });
      setSelectedId(session.sessionId);
      await Promise.all([loadIndex(), loadSessions(applied)]);
      if (result.sessionId) await loadRead(result.sessionId);
    } catch (e) {
      setNotice({
        kind: "error",
        text: noBridge(e)
          ? "No bridge — importing needs the Electron facade."
          : `Import failed: ${errText(e)}`,
      });
    } finally {
      setBusy(null);
    }
  }, [canvasId, applied, loadIndex, loadSessions, loadRead]);

  const hits = selected?.hits ?? [];

  return (
    <div className="flex flex-col gap-2.5 p-3 text-xs">
      <div className="flex items-center gap-2">
        <Library className={cn("size-4 shrink-0", error ? "text-rose-400" : "text-amber-400")} />
        <span className="font-semibold flex-1">Session library</span>
        <Badge variant="outline" className="text-[9px] h-4 px-1.5">
          {loading ? "working" : error ? "error" : `${rows.length} found`}
        </Badge>
        <Button
          variant="ghost"
          size="icon"
          className="size-6"
          onClick={() => { void loadSessions(applied); void loadIndex(); }}
          aria-label="Refresh session library"
          title="Refresh"
        >
          <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
        </Button>
      </div>

      {notice && (
        <div className={cn(
          "rounded-md px-2 py-1.5 flex items-start gap-1.5 border text-[10px]",
          notice.kind === "ok" ? "bg-emerald-500/10 text-emerald-200 border-emerald-500/20"
            : notice.kind === "warn" ? "bg-amber-500/10 text-amber-200 border-amber-500/20"
              : "bg-rose-500/10 text-rose-200 border-rose-500/20",
        )}>
          {notice.kind === "ok" ? <Check className="size-3 shrink-0 mt-px" /> : <AlertTriangle className="size-3 shrink-0 mt-px" />}
          <span>{notice.text}</span>
        </div>
      )}
      {indexError && <div className="text-[10px] text-rose-300">{indexError}</div>}
      {warnings.map((w) => (
        <div key={w} className="text-[10px] text-amber-300 flex items-start gap-1">
          <AlertTriangle className="size-3 shrink-0 mt-px" /> <span>{w}</span>
        </div>
      ))}

      <div className="flex gap-1.5">
        <Input
          value={pattern}
          onChange={(e) => setPattern(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") onSearch(); }}
          placeholder="search titles, folders, ids and transcript lines"
          className="h-7 text-[11px]"
          spellCheck={false}
          aria-label="Search local agent sessions"
        />
        <Button size="sm" variant="outline" className="h-7 text-[11px] shrink-0" disabled={loading} onClick={onSearch}>
          <Search className="size-3 mr-1" /> Search
        </Button>
        {applied && (
          <Button size="sm" variant="ghost" className="h-7 px-1.5 text-[11px] shrink-0" onClick={onClear} title="Clear search">
            <X className="size-3" />
          </Button>
        )}
      </div>

      <div className="flex items-center gap-1.5">
        <Button
          size="sm"
          variant="outline"
          className="h-7 text-[11px]"
          disabled={busy === "scan"}
          onClick={() => void onScan()}
        >
          {busy === "scan"
            ? <Loader2 className="size-3 mr-1 animate-spin" />
            : <RefreshCw className="size-3 mr-1" />}
          {busy === "scan" ? "Scanning…" : "Scan your other agents"}
        </Button>
        <Badge variant="outline" className="text-[9px] h-4 px-1.5 text-muted-foreground">
          index {library.length}
        </Badge>
      </div>
      {!canvasId && (
        <div className="text-[10px] text-amber-300">No canvas is open — importing is disabled.</div>
      )}

      <div className="space-y-1">
        <div className="text-[10px] uppercase tracking-wider text-muted-foreground/60 font-semibold">
          {applied ? `Matches for “${applied}”` : "Found on this machine"} · {rows.length}
        </div>
        {loading ? (
          <div className="py-3 text-center text-muted-foreground flex items-center justify-center gap-1">
            <Loader2 className="size-3 animate-spin" /> Reading the local session stores…
          </div>
        ) : error ? (
          <div className="py-2 text-rose-300">{error}</div>
        ) : rows.length === 0 ? (
          <div className="py-2 text-muted-foreground">
            {applied
              ? "No session matched that pattern."
              : warnings.length
                ? `No readable sessions listed — ${warnings[0]} Scan again to rebuild the index from the original stores.`
                : "No local sessions found. Scan your other agents, or check their stores."}
          </div>
        ) : (
          rows.map((s) => {
            const rowBusy = busy === `import:${s.sessionId}`;
            return (
              <div
                key={`${s.harness}:${s.sessionId}`}
                className={cn(
                  "rounded-md border px-2 py-1.5 space-y-1",
                  selected?.sessionId === s.sessionId
                    ? "border-violet-500/40 bg-violet-500/10"
                    : "border-border/40",
                )}
              >
                <div className="flex items-center gap-1.5">
                  <button
                    className="flex-1 min-w-0 flex items-center gap-1.5 text-left"
                    onClick={() => setSelectedId(s.sessionId)}
                    title="Preview this session"
                  >
                    <BookOpen className="size-3.5 shrink-0 text-amber-300" />
                    <span className="font-medium truncate">{s.title}</span>
                  </button>
                  <Badge variant="outline" className="text-[8px] h-3.5 px-1 shrink-0">{s.harness}</Badge>
                  {s.tracked && (
                    <Badge variant="outline" className="text-[8px] h-3.5 px-1 shrink-0 text-emerald-300 border-emerald-500/30">
                      tracked
                    </Badge>
                  )}
                </div>
                <div className="font-mono text-[10px] text-muted-foreground truncate" title={s.sessionId}>
                  {s.sessionId}
                </div>
                {s.cwd && (
                  <div
                    className={cn(
                      "font-mono text-[10px] truncate flex items-center gap-1",
                      s.cwdExists === false ? "text-amber-300" : "text-muted-foreground",
                    )}
                    title={s.cwd}
                  >
                    <FolderOpen className="size-3 shrink-0" />
                    <span className="truncate">{s.cwd}</span>
                    {s.cwdExists === false && <span className="shrink-0">(missing)</span>}
                  </div>
                )}
                <div className="flex items-center gap-2 text-[10px] text-muted-foreground">
                  <span className="flex items-center gap-1 shrink-0"><Clock className="size-3" />{fmtTime(s.lastActive)}</span>
                  <span className="shrink-0">{fmtSize(s.sizeBytes)}</span>
                  {!!s.hits?.length && <span className="shrink-0">{s.hits.length} hit(s)</span>}
                  <Button
                    size="sm"
                    variant="ghost"
                    className="h-5 px-1 ml-auto text-[10px] shrink-0"
                    disabled={!canvasId || s.tracked || rowBusy}
                    onClick={() => void onImport(s)}
                    title={s.tracked ? "Already imported into Autumn" : `Import into canvas ${canvasId}`}
                  >
                    {rowBusy ? <Loader2 className="size-3 mr-1 animate-spin" /> : <Download className="size-3 mr-1" />}
                    {s.tracked ? "imported" : rowBusy ? "Importing…" : "Import"}
                  </Button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {selected && (
        <section className="space-y-1.5 rounded-md border border-border/40 bg-background/40 p-2">
          <div className="flex items-center gap-1.5">
            <BookOpen className="size-3.5 shrink-0 text-amber-300" />
            <span className="font-semibold truncate flex-1">{selected.title}</span>
            <Badge variant="outline" className="text-[8px] h-3.5 px-1 shrink-0">{selected.harness}</Badge>
            <Button variant="ghost" size="sm" className="h-5 px-1 text-[10px] shrink-0" onClick={() => setSelectedId(null)}>
              close
            </Button>
          </div>
          <div className="font-mono text-[10px] text-muted-foreground break-all" title={selected.sessionId}>
            {selected.sessionId} · {indexed ? "in index" : "not indexed"}
          </div>

          <div className="text-[10px] uppercase tracking-wider text-muted-foreground/60 font-semibold">Transcript hits</div>
          {hits.length ? (
            hits.map((line, i) => (
              <div key={i} className="font-mono text-[10px] break-all rounded bg-muted/30 px-1.5 py-1">
                {line}
              </div>
            ))
          ) : (
            <div className="text-[10px] text-muted-foreground">
              {applied
                ? "No transcript lines matched — this session matched by title, folder or id."
                : "Search to see the matching transcript lines."}
            </div>
          )}

          <div className="text-[10px] uppercase tracking-wider text-muted-foreground/60 font-semibold pt-1">
            Imported record (metadata only)
          </div>
          <div className="text-[10px] text-muted-foreground">
            Import copies the harness id, engine and title into Autumn — the original transcript body is <span className="text-amber-300">not</span> copied. What follows is only what <code>sessions.read</code> actually stores.
          </div>
          {read.status === "loading" ? (
            <div className="text-[10px] text-muted-foreground flex items-center gap-1"><Loader2 className="size-3 animate-spin" /> Reading the imported record…</div>
          ) : read.status === "ready" ? (
            read.detail.messages.length === 0 ? (
              <div className="text-[10px] text-amber-300">Metadata imported; transcript body not copied — no messages are stored for this record.</div>
            ) : (
              <>
                <div className="text-[10px] text-muted-foreground">Stored messages (from sessions.read):</div>
                {read.detail.messages.slice(0, 5).map((m, i) => (
                  <div key={i} className="rounded border border-border/40 px-1.5 py-1 space-y-0.5">
                    <span className="text-[9px] uppercase tracking-wide text-violet-300">{messageRole(m)}</span>
                    <div className="text-[10px] whitespace-pre-wrap break-all">{messageText(m)}</div>
                  </div>
                ))}
              </>
            )
          ) : read.status === "absent" ? (
            <div className="text-[10px] text-muted-foreground">Not imported into this canvas yet — importing copies metadata only, not the transcript body.</div>
          ) : read.status === "error" ? (
            <div className="text-[10px] text-rose-300">Couldn&apos;t read the imported record: {read.message}</div>
          ) : (
            <div className="text-[10px] text-muted-foreground">Select an imported session to read its stored record.</div>
          )}
        </section>
      )}

      <div className="border-t border-border/40 pt-1.5 text-[9px] leading-relaxed text-muted-foreground/60">
        Discovery skips transcripts under 512 B and caps 300 files per harness and 120 results. Search opens at most 60 files up to 1.5 MB, returns 3 hits per session and truncates each hit line to 300 chars. Titles and working folders come from the first 64 KB. “tracked” means already imported into Autumn, not merely indexed.
      </div>
    </div>
  );
}
