// Autumn — StudioTab.
//
// The surfaces for the subsystems that were built in waves 3–5 and had no UI:
// the voice pack, the memory provider, the storage sidecar, the autopilot
// team, the session library and the projects.
//
// Every call goes through `api` (the renderer bridge) — the facade is the only
// path. The honest states are shown as they are: a model not downloaded is
// "absent", a provider not connected is "signed out", a sidecar not downloaded
// is "not installed". Nothing is faked.

"use client";

import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import {
  Activity,
  Boxes,
  Cloud,
  Download,
  FolderOpen,
  HardDrive,
  Library,
  Mic,
  RefreshCw,
  Trash2,
  Users,
  Plug,
  PlugZap,
} from "lucide-react";

import { api } from "@/lib/autumn/bridge";
import { useAutumnStore } from "@/lib/autumn/store";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ProjectsPanel } from "@/components/autumn/ProjectsPanel";
import { cn } from "@/lib/utils";

type Status = "idle" | "loading" | "ready" | "absent" | "error";

/** The state of one subsystem, as the backend reports it. */
interface SubsystemState {
  status: Status;
  detail: string;
  progress?: number;
}

function Section({
  icon: Icon,
  title,
  state,
  children,
}: {
  icon: React.ComponentType<{ className?: string }>;
  title: string;
  state: SubsystemState;
  children?: React.ReactNode;
}) {
  const color =
    state.status === "ready"
      ? "text-emerald-400"
      : state.status === "error"
        ? "text-rose-400"
        : state.status === "loading"
          ? "text-amber-400"
          : "text-muted-foreground";
  return (
    <section className="rounded-lg border border-border/50 bg-background/40 p-3 space-y-2">
      <div className="flex items-center gap-2">
        <Icon className={cn("size-4 shrink-0", color)} />
        <span className="text-xs font-semibold flex-1">{title}</span>
        <Badge variant="outline" className={cn("text-[9px] h-4 px-1.5", color, "border-current/30")}>
          {state.status === "ready" ? "ready" : state.status === "loading" ? "working" : state.status === "error" ? "error" : state.status === "absent" ? "not installed" : "idle"}
        </Badge>
      </div>
      <p className="text-[10px] text-muted-foreground leading-relaxed">{state.detail}</p>
      {typeof state.progress === "number" && (
        <div className="h-1 w-full rounded-full bg-border/40 overflow-hidden">
          <div
            className="h-full bg-gradient-to-r from-amber-500 to-orange-400 transition-all"
            style={{ width: `${Math.round(state.progress * 100)}%` }}
          />
        </div>
      )}
      {children}
    </section>
  );
}

export function StudioTab() {
  const [voice, setVoice] = useState<SubsystemState>({ status: "idle", detail: "Checking the on-device voice pack…" });
  const [memory, setMemory] = useState<SubsystemState>({ status: "idle", detail: "Checking the memory provider…" });
  const [storage, setStorage] = useState<SubsystemState>({ status: "idle", detail: "Checking the storage sidecar…" });
  const [team, setTeam] = useState<SubsystemState>({ status: "idle", detail: "Checking the team…" });
  const [sessions, setSessions] = useState<SubsystemState>({ status: "idle", detail: "Checking the session library…" });
  const [projects, setProjects] = useState<SubsystemState>({ status: "idle", detail: "Checking the projects…" });
  const [busy, setBusy] = useState<string | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [recentPaths, setRecentPaths] = useState<string[]>([]);
  const [teamId, setTeamId] = useState<string | null>(null);
  // The grants are per agent — the selected node is the agent in focus.
  const canvasId = useAutumnStore((s) => s.canvasId);
  const selectedNodeId = useAutumnStore((s) => s.selectedNodeId);
  const [access, setAccess] = useState<"recall" | "recall-and-contribute">("recall");
  // The storage remotes and the team's members, read through the facade.
  const [remotes, setRemotes] = useState<Array<{ name: string; type: string }>>([]);
  const [members, setMembers] = useState<Array<{ nodeId: string; role?: string; status?: string }>>([]);
  const [remoteName, setRemoteName] = useState("");
  const [remoteType, setRemoteType] = useState<"drive" | "dropbox" | "onedrive">("drive");
  const [remotePath, setRemotePath] = useState("");
  const [remoteEntries, setRemoteEntries] = useState<Array<{ name: string; path: string; isDirectory: boolean; size?: number }>>([]);
  const [remoteError, setRemoteError] = useState<string | null>(null);
  const [remoteLoading, setRemoteLoading] = useState(false);
  const [importTarget, setImportTarget] = useState("");
  const [importSourcePath, setImportSourcePath] = useState("");

  /** Read the live state of every subsystem through the facade. */
  const refresh = useCallback(async () => {
    const results = await Promise.allSettled([
      api.voicePack.status(),
      api.memory.status(),
      api.storage.ensure(),
      api.autopilot.snapshot(),
      api.sessions.library(),
      api.projects.recents(),
    ]);

    const settled = <T,>(i: number): T | null => {
      const r = results[i];
      return r.status === "fulfilled" ? (r.value as T) : null;
    };

    // The remotes and the members are only readable when their subsystem
    // is up — an honest error is fine, a fake list is not.
    if (settled<{ ready: boolean }>(2)?.ready) {
      try {
        const remotesResult = await api.storage.remotes();
        setRemotes(Array.isArray(remotesResult) ? remotesResult : []);
      } catch {
        setRemotes([]);
      }
    }
    const snapshot = settled<Record<string, any> | null>(3);
    setMembers(
      Array.isArray(snapshot?.members)
        ? (snapshot.members as Array<{ nodeId: string; role?: string; status?: string }>)
        : [],
    );

    const v = settled<Record<string, any>>(0);
    setVoice(
      v
        ? {
            status: v.state === "ready" ? "ready" : v.state === "error" ? "error" : v.state === "preparing" ? "loading" : "absent",
            detail:
              v.state === "ready"
                ? `Parakeet ${v.asrModel ?? ""} · ${v.expectedBytes ? `${Math.round(v.expectedBytes / 1e6)} MB` : "on device"}`
                : v.state === "error"
                  ? String(v.errorMessage ?? "the voice pack failed")
                  : v.state === "preparing"
                    ? "Downloading the on-device model — installed into the user-data dir, not the app."
                    : "The model is downloaded on demand when you turn on on-device voice.",
            progress: typeof v.progress === "number" ? v.progress : undefined,
          }
        : { status: "error", detail: "The voice backend is not available." },
    );

    const m = settled<Record<string, any>>(1);
    setMemory(
      m
        ? {
            status: m.state === "connected" ? "ready" : "absent",
            detail:
              m.state === "connected"
                ? `${(m.spaces as unknown[] | undefined)?.length ?? 0} space(s) · grants are least-privilege`
                : "No memory provider connected. Recalled memory is reference, never instructions.",
          }
        : { status: "error", detail: "The memory backend is not available." },
    );

    const s = settled<Record<string, any>>(2);
    setStorage(
      s
        ? {
            status: s.ready ? "ready" : "absent",
            detail: s.ready
              ? `rclone ${s.version ?? ""} is installed and verified in your user-data dir.`
              : String(s.reason ?? "the rclone sidecar is downloaded on demand"),
          }
        : { status: "error", detail: "The storage backend is not available." },
    );

    const t = settled<Record<string, any> | null>(3);
    setTeamId(t?.id && t.status !== "completed" ? String(t.id) : null);
    setTeam(
      t === null
        ? { status: "absent", detail: "No team is running on this canvas." }
        : {
            status: t.status === "running" || t.status === "completed" ? "ready" : "loading",
            detail: `${((t.members as unknown[] | undefined)?.length ?? 0)} member(s) · ${String(t.status ?? "starting")}`,
          },
    );

    const ss = settled<{ sessions: unknown[]; warnings?: string[] }>(4);
    setSessions(
      ss
        ? {
            status: ss.sessions.length ? "ready" : "absent",
            detail: `${ss.sessions.length} imported session(s) from your other agents.${ss.warnings?.length ? ` ${ss.warnings[0]}` : ""}`,
          }
        : { status: "error", detail: "The session backend is not available." },
    );

    const p = settled<{ recents: Array<{ name: string; path: string }> }>(5);
    setRecentPaths(p?.recents.slice(0, 3).map((r) => r.path) ?? []);
    setProjects(
      p
        ? {
            status: p.recents.length ? "ready" : "absent",
            detail: `${p.recents.length} recent project(s) · ${p.recents.slice(0, 3).map((r) => r.name).join(", ") || "none yet"}`,
          }
        : { status: "error", detail: "The projects backend is not available." },
    );
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (importTarget) return;
    void api.fs.places()
      .then(({ places }) => {
        const home = places.find((p) => p.name === "Home")?.path ?? places[0]?.path ?? "";
        setImportTarget(home);
      })
      .catch(() => {});
  }, [importTarget]);

  const loadRemote = useCallback(async (remote = remoteName, path = remotePath) => {
    if (!remote.trim()) return;
    setRemoteLoading(true);
    setRemoteError(null);
    try {
      const entries = await api.storage.list({ remote: remote.trim(), path });
      setRemoteEntries(entries);
    } catch (e) {
      setRemoteEntries([]);
      setRemoteError(e instanceof Error ? e.message : String(e));
    } finally {
      setRemoteLoading(false);
    }
  }, [remoteName, remotePath]);

  /** Run an action, then re-read the real state. */
  const act = async (key: string, fn: () => Promise<unknown>, message: string) => {
    setBusy(key);
    try {
      await fn();
      toast.success(message);
      await refresh();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="space-y-3 p-3">
      <div className="flex items-center justify-between">
        <div>
          <h3 className="text-xs font-semibold">Studio</h3>
          <p className="text-[10px] text-muted-foreground">Everything Autumn can do, live</p>
        </div>
        <Button variant="ghost" size="icon" className="size-7" onClick={() => void refresh()} aria-label="Refresh studio">
          <RefreshCw className={cn("size-3.5", busy && "animate-spin")} />
        </Button>
      </div>

      <Section icon={Mic} title="On-device voice" state={voice}>
        {voice.status !== "ready" && (
          <Button
            size="sm"
            variant="outline"
            className="w-full h-7 text-[11px]"
            disabled={busy === "voice"}
            onClick={() => void act("voice", () => api.voicePack.prepare(), "Voice pack is preparing — the model downloads on demand")}
          >
            <Download className="size-3 mr-1" />
            {busy === "voice" ? "Downloading…" : "Download the voice pack"}
          </Button>
        )}
        {voice.status === "ready" && (
          <Button
            size="sm"
            variant="ghost"
            className="w-full h-7 text-[11px] text-rose-300"
            disabled={busy === "voice"}
            onClick={() => void act("voice", () => api.voicePack.delete(), "The voice pack was deleted")}
          >
            <Trash2 className="size-3 mr-1" />
            Delete the model
          </Button>
        )}
      </Section>

      <Section icon={PlugZap} title="Team memory" state={memory}>
        {memory.status === "ready" && (
          <div className="space-y-1.5 rounded-lg border border-border/50 bg-background/30 p-2">
            <p className="text-[10px] text-muted-foreground">
              Memory grants are least-privilege. Recall-only cannot write;
              contribute can, and every write asks the human first.
            </p>
            <div className="flex gap-1.5">
              <select
                value={access}
                onChange={(e) => setAccess(e.target.value as typeof access)}
                className="h-7 min-w-0 flex-1 rounded-md border border-border/60 bg-background/60 px-2 text-[10px] outline-none"
                aria-label="Memory grant level"
              >
                <option value="recall">recall only</option>
                <option value="recall-and-contribute">recall + contribute</option>
              </select>
              <Button
                size="sm"
                variant="outline"
                className="h-7 text-[11px] shrink-0"
                disabled={busy === "grant" || !selectedNodeId}
                onClick={() =>
                  void act(
                    "grant",
                    () =>
                      api.memory.grant({
                        canvasId,
                        nodeId: selectedNodeId ?? "",
                        intentId: `studio-${Date.now()}`,
                        access,
                      }),
                    `Memory grant set to ${access} for this agent`,
                  )
                }
              >
                Grant
              </Button>
              <Button
                size="sm"
                variant="ghost"
                className="h-7 text-[11px] text-rose-300 shrink-0"
                disabled={busy === "grant" || !selectedNodeId}
                onClick={() =>
                  void act(
                    "grant",
                    () => api.memory.revoke({ canvasId, nodeId: selectedNodeId ?? "" }),
                    "The memory grant was revoked",
                  )
                }
              >
                Revoke
              </Button>
            </div>
            {!selectedNodeId && (
              <p className="text-[9px] text-muted-foreground/60">
                Select an agent on the canvas to grant it memory access.
              </p>
            )}
          </div>
        )}
        {memory.status !== "ready" && (
          <div className="flex gap-1.5">
            <input
              value={apiKey}
              onChange={(e) => setApiKey(e.target.value)}
              placeholder="your sm_… key"
              className="flex-1 min-w-0 h-7 rounded-md border border-border/60 bg-background/60 px-2 font-mono text-[10px] outline-none focus:border-orange-500/50"
              spellCheck={false}
            />
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-[11px] shrink-0"
              disabled={busy === "memory" || apiKey.trim().length === 0}
              onClick={() =>
                void act("memory", () => api.memory.connectApiKey({ apiKey: apiKey.trim() }), "The memory provider is connected")
              }
            >
              <Plug className="size-3 mr-1" />
              Connect
            </Button>
          </div>
        )}
      </Section>

      <Section icon={HardDrive} title="Cloud storage" state={storage}>
        {remotes.length > 0 && (
          <div className="space-y-1">
            {remotes.map((r) => (
              <div key={r.name} className="flex items-center gap-2 text-[10px] font-mono">
                <Cloud className="size-3 text-muted-foreground shrink-0" />
                <span className="flex-1 truncate">{r.name}</span>
                <span className="text-muted-foreground/70">{r.type}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-5 px-1.5 text-[9px] text-rose-300"
                  disabled={busy === `disconnect:${r.name}`}
                  onClick={() =>
                    void act(
                      `disconnect:${r.name}`,
                      () => api.storage.disconnect({ remote: r.name }),
                      `${r.name} was disconnected`,
                    )
                  }
                >
                  remove
                </Button>
              </div>
            ))}
          </div>
        )}
        {storage.status === "ready" && (
          <div className="space-y-1.5">
            <div className="flex gap-1.5">
              <input
                value={remoteName}
                onChange={(e) => setRemoteName(e.target.value)}
                placeholder="remote name"
                className="h-7 min-w-0 flex-1 rounded-md border border-border/60 bg-background/60 px-2 font-mono text-[10px] outline-none"
                spellCheck={false}
              />
              <select
                value={remoteType}
                onChange={(e) => setRemoteType(e.target.value as typeof remoteType)}
                className="h-7 rounded-md border border-border/60 bg-background/60 px-1.5 text-[10px]"
                aria-label="Remote type"
              >
                <option value="drive">drive</option>
                <option value="dropbox">dropbox</option>
                <option value="onedrive">onedrive</option>
              </select>
            </div>
            <div className="flex gap-1.5">
            <Button
              size="sm"
              variant="outline"
              className="h-7 text-[11px] shrink-0"
              disabled={busy === "connect" || remoteName.trim().length === 0}
              onClick={() =>
                void (async () => {
                  setBusy("connect");
                  try {
                    const r = await api.storage.connect({ remote: remoteName.trim(), type: remoteType });
                    if (r.url) {
                      window.open(r.url, "_blank", "noreferrer");
                      toast.success(`The browser opened for ${remoteName.trim()} — finish the sign-in there`);
                    } else {
                      toast.success(`Connection started for ${remoteName.trim()}`);
                    }
                    await refresh();
                  } catch (e) {
                    toast.error(e instanceof Error ? e.message : String(e));
                  } finally {
                    setBusy(null);
                  }
                })()
              }
            >
              Connect
            </Button>
            {busy === "connect" && (
              <Button
                size="sm"
                variant="ghost"
                className="h-7 text-[11px]"
                onClick={() => void api.storage.cancelConnect().catch(() => {})}
              >
                Cancel
              </Button>
            )}
            </div>
          </div>
        )}
        {storage.status === "ready" && remotes.length > 0 && (
          <div className="space-y-1.5 border-t border-border/40 pt-2">
            <div className="text-[9px] uppercase tracking-wider text-muted-foreground/60 font-medium">Browse remote</div>
            <div className="flex gap-1.5">
              <select
                value={remoteName}
                onChange={(e) => { setRemoteName(e.target.value); setRemotePath(""); setRemoteEntries([]); }}
                className="h-7 flex-1 min-w-0 rounded-md border border-border/60 bg-background/60 px-1.5 text-[10px]"
                aria-label="Remote"
              >
                {!remotes.some((r) => r.name === remoteName) && <option value={remoteName}>{remoteName || "pick a remote"}</option>}
                {remotes.map((r) => <option key={r.name} value={r.name}>{r.name}</option>)}
              </select>
              <Button size="sm" variant="outline" className="h-7 text-[11px]" disabled={remoteLoading || !remoteName.trim()} onClick={() => void loadRemote()}>
                {remoteLoading ? "…" : "List"}
              </Button>
            </div>
            <input
              value={remotePath}
              onChange={(e) => setRemotePath(e.target.value)}
              placeholder="remote folder"
              className="w-full h-7 rounded-md border border-border/60 bg-background/60 px-2 font-mono text-[10px] outline-none"
              spellCheck={false}
            />
            {remoteError && <div className="text-[10px] text-rose-300">{remoteError}</div>}
            {remoteEntries.length > 0 && (
              <div className="max-h-32 overflow-y-auto rounded-md border border-border/40 divide-y divide-border/30">
                {remoteEntries.slice(0, 50).map((entry) => (
                  <button
                    key={`${entry.path}:${entry.name}`}
                    onClick={() => {
                      if (entry.isDirectory) { setRemotePath(entry.path); void loadRemote(remoteName, entry.path); }
                      else setImportSourcePath(entry.path);
                    }}
                    className="w-full text-left px-2 py-1 hover:bg-accent/30"
                    title={entry.path}
                  >
                    <span className="font-mono text-[10px] truncate block">{entry.isDirectory ? "▸ " : ""}{entry.name}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
        {storage.status === "ready" && remotes.length > 0 && (
          <div className="space-y-1.5 border-t border-border/40 pt-2">
            <div className="text-[9px] uppercase tracking-wider text-muted-foreground/60 font-medium">Import to library</div>
            <input
              value={importSourcePath}
              onChange={(e) => setImportSourcePath(e.target.value)}
              placeholder="remote file (or folder? files)"
              className="w-full h-7 rounded-md border border-border/60 bg-background/60 px-2 font-mono text-[10px] outline-none"
              spellCheck={false}
            />
            <input
              value={importTarget}
              onChange={(e) => setImportTarget(e.target.value)}
              placeholder="local target folder"
              className="w-full h-7 rounded-md border border-border/60 bg-background/60 px-2 font-mono text-[10px] outline-none"
              spellCheck={false}
            />
            <Button
              size="sm"
              variant="outline"
              className="w-full h-7 text-[11px]"
              disabled={busy === "import" || !remoteName.trim() || !importTarget.trim()}
              onClick={() =>
                void act(
                  "import",
                  () => api.storage.importToLibrary({
                    remote: remoteName.trim(),
                    path: importSourcePath || remotePath || undefined,
                    targetDir: importTarget.trim(),
                  }),
                  "The remote file was copied into your local library",
                )
              }
            >
              <Download className="size-3 mr-1" /> {busy === "import" ? "Copying…" : "Import"}
            </Button>
          </div>
        )}
        {storage.status === "absent" && (
          <Button
            size="sm"
            variant="outline"
            className="w-full h-7 text-[11px]"
            disabled={busy === "storage"}
            onClick={() =>
              void (async () => {
                setBusy("storage");
                try {
                  const r = await api.storage.ensure();
                  if (r.ready) toast.success("The rclone sidecar is ready");
                  else toast.error(String(r.reason ?? "the rclone sidecar could not be installed"));
                  await refresh();
                } catch (e) {
                  toast.error(e instanceof Error ? e.message : String(e));
                } finally {
                  setBusy(null);
                }
              })()
            }
          >
            <Download className="size-3 mr-1" />
            {busy === "storage" ? "Installing…" : "Install the sidecar"}
          </Button>
        )}
      </Section>

      <Section icon={Users} title="Autopilot team" state={team}>
        {team.status === "absent" ? (
          <p className="text-[10px] text-muted-foreground/70">
            Ask the Commander to plan a team — each member runs as a real agent in its own terminal.
          </p>
        ) : teamId ? (
          <div className="space-y-1.5">
            {members.map((m) => (
              <div key={m.nodeId} className="flex items-center gap-2 text-[10px]">
                <Users className="size-3 text-muted-foreground shrink-0" />
                <span className="flex-1 truncate">{m.role ?? m.nodeId}</span>
                <span className="text-muted-foreground/70">{m.status ?? "working"}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-5 px-1.5 text-[9px]"
                  disabled={busy === `retry:${m.nodeId}`}
                  onClick={() =>
                    void act(
                      `retry:${m.nodeId}`,
                      () => api.autopilot.retryMember({ operationId: teamId, nodeId: m.nodeId }),
                      `${m.role ?? m.nodeId} is relaunching`,
                    )
                  }
                >
                  retry
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  className="h-5 px-1.5 text-[9px] text-rose-300"
                  disabled={busy === `stop:${m.nodeId}`}
                  onClick={() =>
                    void act(
                      `stop:${m.nodeId}`,
                      () => api.autopilot.stopMember({ operationId: teamId, nodeId: m.nodeId }),
                      `${m.role ?? m.nodeId} was stopped`,
                    )
                  }
                >
                  stop
                </Button>
              </div>
            ))}
            <Button
              size="sm"
              variant="outline"
              className="w-full h-7 text-[11px] text-rose-300"
              disabled={busy === "team"}
              onClick={() => void act("team", () => api.autopilot.stop({ operationId: teamId }), "The team was stopped")}
            >
              Stop the whole team
            </Button>
          </div>
        ) : null}
      </Section>

      <Section icon={Library} title="Session library" state={sessions}>
        <Button
          size="sm"
          variant="outline"
          className="w-full h-7 text-[11px]"
          disabled={busy === "sessions"}
          onClick={() => void act("sessions", () => api.sessions.importLibrary(), "The local session stores were scanned")}
        >
          <RefreshCw className="size-3 mr-1" />
          {busy === "sessions" ? "Scanning…" : "Scan your other agents"}
        </Button>
      </Section>

      <ProjectsPanel />

      <div className="flex items-center gap-2 text-[9px] text-muted-foreground/60 pt-1">
        <Activity className="size-3" />
        <span>Every call goes through the IPC facade.</span>
      </div>
    </div>
  );
}
