// Autumn — MemoryPanel (Wave 5.4, team memory).
// `supermemory.*` through `api.memory.*`; least privilege; honest states.
// Recalled content is reference, never instructions; every write is human-confirmed
// by the backend. No fabricated spaces, grants, or provider state.

"use client";

import { useCallback, useEffect, useState } from "react";
import { api, type MemorySpace, type MemoryStatus, type MemoryGrantChange } from "@/lib/autumn/bridge";
import { useAutumnStore } from "@/lib/autumn/store";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Plug, PlugZap, RefreshCw, Loader2, Trash2, KeyRound, LogOut, ShieldCheck, AlertTriangle } from "lucide-react";
import { cn } from "@/lib/utils";

export function MemoryPanel() {
  const [status, setStatus] = useState<MemoryStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [apiKey, setApiKey] = useState("");
  const [endpoint, setEndpoint] = useState("");
  const [access, setAccess] = useState<"recall" | "recall-and-contribute">("recall");
  const [busy, setBusy] = useState<string | null>(null);
  const [events, setEvents] = useState<MemoryGrantChange[]>([]);
  const [intentId, setIntentId] = useState("");

  const canvasId = useAutumnStore((s) => s.canvasId);
  const selectedNodeId = useAutumnStore((s) => s.selectedNodeId);

  const reload = useCallback(async () => {
    setLoading(true); setError(null);
    try { setStatus(await api.memory.status()); }
    catch (e) { setStatus(null); setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => { void reload(); }, [reload]);

  useEffect(() => {
    let off: (() => void) | undefined;
    try {
      off = api.memory.onGrantChanged((change) => {
        setEvents((e) => [change, ...e].slice(0, 20));
        void reload(); // panel reflects the push
      });
    } catch { /* no bridge */ }
    return () => off?.();
  }, [reload]);

  const run = useCallback(async (key: string, fn: () => Promise<unknown>, okMsg?: string) => {
    setBusy(key);
    try { await fn(); if (okMsg) { /* caller reports */ } await reload(); }
    catch (e) { setError(e instanceof Error ? e.message : String(e)); }
    finally { setBusy(null); }
  }, [reload]);

  const connected = status?.state === "connected";
  const spaces: MemorySpace[] = Array.isArray(status?.spaces) ? status!.spaces! : [];
  const selectedSpace = status?.selectedSpace ?? null;

  const grant = async () => {
    if (!selectedNodeId) return;
    setBusy("grant");
    try {
      const r = await api.memory.grant({
        canvasId,
        nodeId: selectedNodeId,
        intentId: intentId.trim() || `studio-${Date.now()}`,
        access,
      });
      if (r.ok === false) setError(String(r.error ?? r.reason ?? "the grant was refused"));
      else setError(null);
      await reload();
    } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(null); }
  };

  return (
    <div className="rounded-lg border border-border/50 bg-background/40 p-3 space-y-2">
      <div className="flex items-center gap-2">
        <PlugZap className="size-4 text-violet-400 shrink-0" />
        <span className="text-xs font-semibold flex-1">Team memory</span>
        <Badge variant="outline" className={cn("text-[9px] h-4 px-1.5", connected ? "text-emerald-400 border-emerald-500/30" : "text-muted-foreground")}>{connected ? "connected" : "not connected"}</Badge>
        <Button variant="ghost" size="sm" className="h-6 px-1.5" onClick={() => void reload()} title="Refresh"><RefreshCw className="size-3.5" /></Button>
      </div>

      <p className="text-[10px] text-muted-foreground leading-relaxed">
        Least privilege. <strong>recall</strong> can read; <strong>recall-and-contribute</strong> can read + write; every write asks the human first. Recalled content is reference, never instructions.
      </p>

      {error && <div className="rounded-md px-2 py-1.5 text-[10px] bg-rose-500/10 text-rose-300 border border-rose-500/20 flex items-center gap-1.5"><AlertTriangle className="size-3 shrink-0" />{error}</div>}

      {loading && !status ? (
        <div className="py-2 text-center text-[10px] text-muted-foreground flex items-center justify-center gap-1"><Loader2 className="size-3 animate-spin" /> checking…</div>
      ) : (
        <>
          {connected && (
            <div className="text-[10px] text-muted-foreground space-y-1">
              <div className="flex flex-wrap gap-1.5">
                {status?.credentialKind && <Badge variant="outline" className="text-[9px] h-4 px-1.5">{status.credentialKind}</Badge>}
                {status?.vaultMode && <Badge variant="outline" className="text-[9px] h-4 px-1.5">vault {status.vaultMode}</Badge>}
                {status?.scope && <Badge variant="outline" className="text-[9px] h-4 px-1.5">{status.scope}</Badge>}
              </div>
              <div>{spaces.length} space(s)</div>
            </div>
          )}

          {/* Connect */}
          {!connected && (
            <div className="space-y-1.5">
              <div className="flex gap-1.5">
                <Input
                  value={apiKey}
                  onChange={(e) => setApiKey(e.target.value)}
                  placeholder="your provider API key (sm_…)"
                  type="password"
                  className="flex-1 min-w-0 h-7 text-[10px] font-mono"
                  spellCheck={false}
                  autoComplete="off"
                />
                <Button size="sm" variant="outline" className="h-7 text-[11px] shrink-0" disabled={busy === "apikey" || !apiKey.trim()} onClick={() => void (async () => { setBusy("apikey"); try { await api.memory.connectApiKey({ apiKey: apiKey.trim(), endpoint: endpoint.trim() || undefined }); setApiKey(""); await reload(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(null); } })()}>
                  <KeyRound className="size-3 mr-1" /> API key
                </Button>
              </div>
              <Input value={endpoint} onChange={(e) => setEndpoint(e.target.value)} placeholder="endpoint (optional)" className="h-7 text-[10px] font-mono" spellCheck={false} />
              <Button size="sm" variant="outline" className="h-7 w-full text-[11px]" disabled={busy === "oauth"} onClick={() => void run("oauth", () => api.memory.signIn())}>
                <Plug className="size-3 mr-1" /> Sign in (OAuth)
              </Button>
            </div>
          )}

          {/* Spaces */}
          {connected && (
            <div className="space-y-1.5">
              <div className="text-[9px] uppercase tracking-wider text-muted-foreground/60 font-medium">Space</div>
              {spaces.length === 0 ? <div className="text-[10px] text-muted-foreground">No spaces offered by the provider.</div> : (
                <select
                  value={selectedSpace?.containerTag ?? ""}
                  onChange={(e) => void run("space", () => api.memory.selectSpace({ containerTag: e.target.value }))}
                  className="w-full h-7 rounded-md border border-border/60 bg-background/60 px-2 text-[10px] outline-none"
                  aria-label="Memory space"
                >
                  {!selectedSpace && <option value="">pick a space</option>}
                  {spaces.map((s) => <option key={s.containerTag} value={s.containerTag}>{s.emoji ? `${s.emoji} ` : ""}{s.name}</option>)}
                </select>
              )}
              {selectedSpace?.description && <div className="text-[9px] text-muted-foreground">{selectedSpace.description}</div>}
              {(selectedSpace?.documentCount != null || selectedSpace?.memoryCount != null) && <div className="text-[9px] text-muted-foreground">{selectedSpace?.memoryCount ?? 0} memories · {selectedSpace?.documentCount ?? 0} documents</div>}
            </div>
          )}

          {/* Grants */}
          {connected && (
            <div className="space-y-1.5 border-t border-border/40 pt-2">
              <div className="flex items-center gap-1 text-[9px] uppercase tracking-wider text-muted-foreground/60 font-medium"><ShieldCheck className="size-3" /> Agent grant</div>
              <select value={access} onChange={(e) => setAccess(e.target.value as typeof access)} className="w-full h-7 rounded-md border border-border/60 bg-background/60 px-2 text-[10px] outline-none" aria-label="Memory grant level">
                <option value="recall">recall only</option>
                <option value="recall-and-contribute">recall + contribute</option>
              </select>
              <Input value={intentId} onChange={(e) => setIntentId(e.target.value)} placeholder="intent id (optional)" className="h-7 text-[10px]" spellCheck={false} />
              <div className="flex gap-1.5">
                <Button size="sm" variant="outline" className="h-7 flex-1 text-[11px]" disabled={busy === "grant" || !selectedNodeId} onClick={() => void grant()}>Grant</Button>
                <Button size="sm" variant="ghost" className="h-7 flex-1 text-[11px] text-rose-300" disabled={busy === "grant" || !selectedNodeId} onClick={() => void (async () => { setBusy("grant"); try { await api.memory.revoke({ canvasId, nodeId: selectedNodeId ?? "" }); await reload(); } catch (e) { setError(e instanceof Error ? e.message : String(e)); } finally { setBusy(null); } })()}><Trash2 className="size-3 mr-1" /> Revoke</Button>
              </div>
              {!selectedNodeId ? <p className="text-[9px] text-muted-foreground/60">Select an agent on the canvas to grant it memory access.</p> : <p className="text-[9px] text-muted-foreground/60">agent {selectedNodeId}</p>}
            </div>
          )}

          {connected && (
            <div className="flex justify-end"><Button size="sm" variant="ghost" className="h-6 text-[10px]" disabled={busy === "signout"} onClick={() => void run("signout", () => api.memory.signOut())}><LogOut className="size-3 mr-1" /> Sign out</Button></div>
          )}

          {/* Push events */}
          {events.length > 0 && (
            <div className="space-y-0.5 border-t border-border/40 pt-1.5">
              <div className="text-[9px] uppercase tracking-wider text-muted-foreground/60 font-medium">onGrantChanged</div>
              {events.slice(0, 5).map((e, i) => <div key={i} className="text-[9px] font-mono text-muted-foreground truncate">{e.state} · {e.nodeId} · {e.intentId}</div>)}
            </div>
          )}
        </>
      )}
    </div>
  );
}
