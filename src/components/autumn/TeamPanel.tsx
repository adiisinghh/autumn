// Autumn — TeamPanel (Wave 5.5, autopilot).
// Real team under one node; `autopilot.*` through `api.autopilot.*`.
// Members + roles + statuses + worker reports; per-member retry/stop/release;
// start/stop team; `onChanged` progress stream. No fake members or progress.

"use client";

import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/autumn/bridge";
import { useAutumnStore } from "@/lib/autumn/store";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Users, RefreshCw, Loader2, Play, Square, RotateCcw, Terminal, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";

interface AutopilotMember {
  slotId?: string;
  nodeId: string;
  canvasId?: string;
  role?: string;
  harness?: string;
  model?: string;
  task?: string;
  status?: string;
  summary?: string;
  error?: string;
  dependsOn?: string[];
}

interface AutopilotSnapshot {
  id: string;
  canvasId: string;
  objective?: string;
  status?: string;
  repoRoot?: string;
  members: AutopilotMember[];
  createdAt?: number;
  updatedAt?: number;
}

const RETRYABLE = new Set(["needs-setup", "failed", "stuck"]);
const STOPPABLE = new Set(["queued", "isolating", "launching", "connecting", "ready", "working", "needs-input", "stuck", "failed", "needs-setup"]);
const RELEASABLE_TEAM = new Set(["stopped", "interrupted", "failed"]);

function statusColor(s = "") {
  if (s === "done" || s === "released") return "text-emerald-400";
  if (s === "stuck" || s === "failed" || s === "needs-setup") return "text-rose-300";
  if (s === "needs-input") return "text-amber-300";
  return "text-muted-foreground";
}

export function TeamPanel() {
  const canvasId = useAutumnStore((s) => s.canvasId);
  const [snapshot, setSnapshot] = useState<AutopilotSnapshot | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  // Start form. One member team here; Commander can propose richer teams.
  const [objective, setObjective] = useState("");
  const [task, setTask] = useState("");
  const [role, setRole] = useState("builder");
  const [harness, setHarness] = useState("opencode");
  const [repoRoot, setRepoRoot] = useState("");

  const operationId = snapshot?.id ?? null;
  const members = Array.isArray(snapshot?.members) ? snapshot!.members! : [];
  const teamStopped = snapshot ? RELEASABLE_TEAM.has(snapshot.status ?? "") : false;
  const teamActive = snapshot ? ["starting", "running", "stopping"].includes(snapshot.status ?? "") : false;

  const applySnapshot = useCallback((s: AutopilotSnapshot | null) => { setSnapshot(s); }, []);

  const reload = useCallback(async () => {
    setLoading(true); setError(null);
    try { applySnapshot(await api.autopilot.snapshot({ canvasId }) as AutopilotSnapshot | null); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }, [applySnapshot, canvasId]);

  useEffect(() => { void reload(); }, [reload]);

  // Seed repo root from recents/default; team ops still validate a real git repo.
  useEffect(() => {
    if (repoRoot) return;
    void (async () => {
      try {
        const { recents } = await api.projects.recents();
        const recent = recents.find((r) => !r.missing)?.path;
        if (recent) { setRepoRoot(recent); return; }
      } catch { /* */ }
      try { const r = await api.projects.defaultDir(); setRepoRoot(r.path); } catch { /* */ }
    })();
  }, [repoRoot]);

  useEffect(() => {
    let off: (() => void) | undefined;
    try {
      off = api.autopilot.onChanged((s) => {
        const snap = s as AutopilotSnapshot | null;
        if (!snap || snap.canvasId !== canvasId) return;
        // Progress streams in; keep the newest snapshot for this canvas.
        if (!operationId || snap.id === operationId) applySnapshot(snap);
        else applySnapshot(snap); // newest team on this canvas
      });
    } catch { /* no bridge */ }
    return () => off?.();
  }, [applySnapshot, canvasId, operationId]);

  const start = async () => {
    if (!objective.trim() || !repoRoot.trim()) return;
    setBusy("team"); setError(null);
    try {
      const proposal = {
        version: 1,
        kind: "team_proposal",
        objective: objective.trim(),
        optimize: "balanced",
        agents: [{ slotId: "s1", role: role.trim() || "builder", harness: harness.trim() || "opencode", candidateId: "candidate-1" }],
        assignments: [{ slotId: "s1", task: task.trim() || objective.trim(), dependsOn: [] }],
        connections: [],
      };
      const r = await api.autopilot.start({
        canvasId,
        proposal,
        candidates: [{ candidateId: "candidate-1" }],
        repoRoot: repoRoot.trim(),
      }) as { ok: boolean; operation?: AutopilotSnapshot; error?: string };
      if (!r.ok) { setError(String(r.error ?? "the team was refused")); return; }
      if (r.operation) applySnapshot(r.operation);
      await reload();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(null); }
  };

  const stopTeam = async () => {
    if (!operationId) return;
    setBusy("team");
    try { await api.autopilot.stop({ operationId }); await reload(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(null); }
  };

  const memberAction = async (key: string, fn: () => Promise<unknown>) => {
    setBusy(key);
    try { await fn(); await reload(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(null); }
  };

  return (
    <section className="rounded-lg border border-border/50 bg-background/40 p-3 space-y-2">
      <div className="flex items-center gap-2">
        <Users className="size-4 text-orange-400 shrink-0" />
        <span className="text-xs font-semibold flex-1">Autopilot team</span>
        {snapshot?.status && <Badge variant="outline" className="text-[9px] h-4 px-1.5">{snapshot.status}</Badge>}
        <Button variant="ghost" size="sm" className="h-6 px-1.5" onClick={() => void reload()} title="Refresh"><RefreshCw className="size-3.5" /></Button>
      </div>

      <p className="text-[10px] text-muted-foreground/70">One real agent process per member, each in its own terminal; worker reports stream in. Missing CLIs stay <strong>needs-setup</strong>; nothing is faked.</p>
      {error && <div className="rounded-md px-2 py-1.5 text-[10px] bg-rose-500/10 text-rose-300 border border-rose-500/20 flex items-center gap-1.5"><AlertTriangle className="size-3 shrink-0" />{error}</div>}

      {!snapshot ? (
        <div className="space-y-1.5">
          <Input value={objective} onChange={(e) => setObjective(e.target.value)} placeholder="team objective" className="h-7 text-xs" />
          <Input value={task} onChange={(e) => setTask(e.target.value)} placeholder="member task (optional)" className="h-7 text-xs" />
          <div className="flex gap-1.5"><Input value={role} onChange={(e) => setRole(e.target.value)} placeholder="role" className="h-7 text-xs" /><Input value={harness} onChange={(e) => setHarness(e.target.value)} placeholder="harness" className="h-7 text-xs" /></div>
          <Input value={repoRoot} onChange={(e) => setRepoRoot(e.target.value)} placeholder="local Git repository path" className="h-7 text-xs font-mono" spellCheck={false} />
          <Button size="sm" className="h-7 w-full" disabled={busy === "team" || !objective.trim() || !repoRoot.trim()} onClick={() => void start()}><Play className="size-3 mr-1" /> {busy === "team" ? "Starting…" : "Start team"}</Button>
          {loading && <div className="text-[10px] text-muted-foreground text-center flex items-center justify-center gap-1"><Loader2 className="size-3 animate-spin" /> checking…</div>}
        </div>
      ) : (
        <div className="space-y-1.5">
          {snapshot.objective && <div className="text-[10px] font-medium truncate" title={snapshot.objective}>{snapshot.objective}</div>}
          {snapshot.repoRoot && <div className="font-mono text-[9px] text-muted-foreground truncate" title={snapshot.repoRoot}>{snapshot.repoRoot}</div>}

          {members.length === 0 ? <div className="text-[10px] text-muted-foreground">No members.</div> : members.map((m) => {
            const nodeId = m.nodeId;
            const mstatus = m.status ?? "working";
            return (
              <div key={nodeId} className="rounded-md border border-border/40 px-2 py-1.5 space-y-1">
                <div className="flex items-center gap-2 text-[10px]">
                  <Users className="size-3 text-muted-foreground shrink-0" />
                  <span className="flex-1 truncate" title={m.task}>{m.role ?? nodeId}</span>
                  <span className={cn("shrink-0", statusColor(mstatus))}>{mstatus}</span>
                </div>
                <div className="flex flex-wrap gap-1 text-[9px] text-muted-foreground/70"><span>{m.harness ?? ""}</span>{m.slotId && <span>slot {m.slotId}</span>}<span className="font-mono truncate" title={nodeId}>{nodeId}</span></div>
                {m.task && <div className="text-[9px] text-muted-foreground truncate" title={m.task}>task: {m.task}</div>}
                {(m.summary || m.error) && <div className={cn("text-[9px] leading-snug", m.error ? "text-rose-300" : "text-muted-foreground")}>{m.error ?? m.summary}</div>}
                <div className="flex items-center gap-1">
                  <Button size="sm" variant="ghost" className="h-5 px-1.5 text-[9px]" disabled={busy === `retry:${nodeId}` || !operationId || !RETRYABLE.has(mstatus)} onClick={() => void memberAction(`retry:${nodeId}`, () => api.autopilot.retryMember({ operationId: operationId!, nodeId }))}><RotateCcw className="size-3 mr-0.5" /> retry</Button>
                  <Button size="sm" variant="ghost" className="h-5 px-1.5 text-[9px] text-rose-300" disabled={busy === `stop:${nodeId}` || !operationId || !STOPPABLE.has(mstatus)} onClick={() => void memberAction(`stop:${nodeId}`, () => api.autopilot.stopMember({ operationId: operationId!, nodeId }))}><Square className="size-3 mr-0.5" /> stop</Button>
                  <Button size="sm" variant="ghost" className="h-5 px-1.5 text-[9px]" disabled={busy === `release:${nodeId}` || !operationId || !teamStopped || mstatus === "released"} onClick={() => void memberAction(`release:${nodeId}`, () => api.autopilot.releaseTerminal({ operationId: operationId!, nodeId }))}><Terminal className="size-3 mr-0.5" /> release</Button>
                </div>
              </div>
            );
          })}

          {operationId && teamActive && <Button size="sm" variant="outline" className="w-full h-7 text-[11px] text-rose-300" disabled={busy === "team"} onClick={() => void stopTeam()}>Stop the whole team</Button>}
          {operationId && !teamActive && <Button size="sm" variant="outline" className="w-full h-7 text-[11px]" disabled={busy === "team"} onClick={() => { /* stopped team's terminal released per member; reset view */ setSnapshot(null); }}>New team</Button>}
        </div>
      )}
    </section>
  );
}
