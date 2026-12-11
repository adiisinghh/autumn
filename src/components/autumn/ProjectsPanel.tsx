// Autumn — ProjectsPanel (Wave 5.2 complete).
// Full-fledged projects surface over `api.projects.*`; no HTTP; honest states.

"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { api, type ProjectRecent, type ProjectRoute, type DiscoveredApp } from "@/lib/autumn/bridge";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  FolderKanban, FolderOpen, FolderGit2, FolderPlus, FolderTree, RefreshCw,
  Loader2, Trash2, ExternalLink, GitBranch, AlertTriangle, ChevronRight, AppWindow, MapPin,
} from "lucide-react";
import { cn } from "@/lib/utils";

type Notice = { kind: "ok" | "error" | "warn"; text: string } | null;

export function ProjectsPanel() {
  const [recents, setRecents] = useState<ProjectRecent[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice>(null);
  const [defaultDir, setDefaultDir] = useState("");
  const [selected, setSelected] = useState<string | null>(null);

  const [createName, setCreateName] = useState("");
  const [createKind, setCreateKind] = useState<"node" | "flutter" | "react-native">("node");
  const [cloneUrl, setCloneUrl] = useState("");
  const [cloneName, setCloneName] = useState("");
  const [openPath, setOpenPath] = useState("");
  const [relocateOld, setRelocateOld] = useState("");
  const [relocateNew, setRelocateNew] = useState("");

  const [routes, setRoutes] = useState<ProjectRoute[]>([]);
  const [apps, setApps] = useState<DiscoveredApp[]>([]);
  const [routesLoading, setRoutesLoading] = useState(false);
  const [childName, setChildName] = useState("");
  const [childLocation, setChildLocation] = useState("");

  const reload = useCallback(async () => {
    setLoading(true); setError(null);
    try { const { recents } = await api.projects.recents(); setRecents(recents); }
    catch (e) { setRecents([]); setError(e instanceof Error ? e.message : String(e)); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    void reload();
    void api.projects.defaultDir().then((r) => setDefaultDir(r.path)).catch(() => {});
  }, [reload]);

  const loadDetails = useCallback(async (path: string) => {
    setRoutesLoading(true); setRoutes([]); setApps([]);
    try {
      const [{ routes }, { apps }] = await Promise.all([
        api.projects.scanRoutes({ path }),
        api.projects.discoverApps({ path }),
      ]);
      setRoutes(routes); setApps(apps);
    } catch { /* honest empty */ } finally { setRoutesLoading(false); }
  }, []);

  const onOpen = useCallback(async (path: string) => {
    try { await api.projects.open({ path }); setNotice({ kind: "ok", text: `Opened ${path}` }); setSelected(path); void loadDetails(path); void reload(); }
    catch (e) { setNotice({ kind: "error", text: `Open failed: ${e instanceof Error ? e.message : String(e)}` }); }
  }, [loadDetails, reload]);

  const pickFolder = useCallback(async () => {
    try {
      const picked = (await api.projects.pickFolder({ title: "Open project folder" })) as { path?: string } | null;
      if (!picked?.path) return; // cancelled
      await onOpen(picked.path);
    } catch (e) { setNotice({ kind: "error", text: `Pick folder failed: ${e instanceof Error ? e.message : String(e)}` }); }
  }, [onOpen]);

  const onCreate = useCallback(async () => {
    const name = createName.trim(); if (!name) return;
    try {
      const r = await api.projects.create({ name, parent: defaultDir || undefined, kind: createKind });
      setNotice({ kind: "ok", text: `Created ${r.path}` }); setCreateName(""); setSelected(r.path); void loadDetails(r.path); void reload();
    } catch (e) { setNotice({ kind: "error", text: `Create failed: ${e instanceof Error ? e.message : String(e)}` }); }
  }, [createName, createKind, defaultDir, loadDetails, reload]);

  const onClone = useCallback(async () => {
    const url = cloneUrl.trim(); if (!url) return;
    try {
      const r = await api.projects.clone({ url, name: cloneName.trim() || undefined, parent: defaultDir || undefined });
      setNotice({ kind: "ok", text: `Cloned ${r.path}` }); setCloneUrl(""); setCloneName(""); setSelected(r.path); void loadDetails(r.path); void reload();
    } catch (e) { setNotice({ kind: "error", text: `Clone failed: ${e instanceof Error ? e.message : String(e)}` }); }
  }, [cloneUrl, cloneName, defaultDir, loadDetails, reload]);

  const onForget = useCallback(async (path: string) => {
    try { await api.projects.forgetRecent({ path }); setNotice({ kind: "ok", text: `Forgot ${path}` }); if (selected === path) { setSelected(null); setRoutes([]); setApps([]); } void reload(); }
    catch (e) { setNotice({ kind: "error", text: `Forget failed: ${e instanceof Error ? e.message : String(e)}` }); }
  }, [selected, reload]);

  const onRelocate = useCallback(async () => {
    if (!relocateOld.trim() || !relocateNew.trim()) return;
    try { await api.projects.relocateRecent({ oldPath: relocateOld.trim(), newPath: relocateNew.trim() }); setNotice({ kind: "ok", text: `Relocated ${relocateOld} → ${relocateNew}` }); setRelocateOld(""); setRelocateNew(""); void reload(); }
    catch (e) { setNotice({ kind: "error", text: `Relocate failed: ${e instanceof Error ? e.message : String(e)}` }); }
  }, [relocateOld, relocateNew, reload]);

  const onIsolated = useCallback(async (path: string) => {
    try { const r = await api.projects.openIsolated({ path }); setNotice({ kind: "ok", text: `Isolated worktree ${r.path} (branch ${r.branch})` }); void reload(); }
    catch (e) { setNotice({ kind: "error", text: `Open isolated failed: ${e instanceof Error ? e.message : String(e)}` }); }
  }, [reload]);

  const onFrameworkRoutes = useCallback(async (kind: "flutter" | "react-native") => {
    if (!selected) return;
    try {
      const r = kind === "flutter" ? await api.projects.flutterRoutes({ path: selected }) : await api.projects.rnRoutes({ path: selected });
      setRoutes(r.routes ?? []); setNotice({ kind: "ok", text: `${kind} routes scanned` });
    } catch (e) { setNotice({ kind: "error", text: `Route scan failed: ${e instanceof Error ? e.message : String(e)}` }); }
  }, [selected]);

  const onDetectPreview = useCallback(async () => {
    if (!selected) return;
    try { await api.projects.detectPreview({ path: selected }); setNotice({ kind: "ok", text: "Preview detection read" }); }
    catch (e) { setNotice({ kind: "error", text: `Detect preview failed: ${e instanceof Error ? e.message : String(e)}` }); }
  }, [selected]);

  const onNewChildLocation = useCallback(async () => {
    if (!selected || !childName.trim()) return;
    try { const r = await api.projects.newChildLocation({ parent: selected, name: childName.trim() }); setChildLocation(r.path); }
    catch (e) { setNotice({ kind: "error", text: `Location failed: ${e instanceof Error ? e.message : String(e)}` }); }
  }, [selected, childName]);

  const sorted = useMemo(() => [...recents].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt), [recents]);

  return (
    <div className="flex flex-col gap-3 p-3 text-xs">
      <div className="flex items-center gap-2"><FolderKanban className="size-4 text-amber-400" /><span className="font-semibold">Projects</span><Button variant="ghost" size="sm" className="h-6 px-1.5 ml-auto" onClick={() => void reload()} title="Refresh"><RefreshCw className="size-3.5" /></Button></div>
      {notice && <div className={cn("rounded-md px-2 py-1.5 flex items-center gap-1.5 border", notice.kind === "ok" ? "bg-emerald-500/10 text-emerald-200 border-emerald-500/20" : notice.kind === "warn" ? "bg-amber-500/10 text-amber-200 border-amber-500/20" : "bg-rose-500/10 text-rose-200 border-rose-500/20")}><AlertTriangle className="size-3 shrink-0" /> {notice.text}</div>}
      {defaultDir && <div className="text-[10px] text-muted-foreground flex items-center gap-1"><MapPin className="size-3" /> default <span className="font-mono truncate" title={defaultDir}>{defaultDir}</span></div>}

      <div className="space-y-1">
        <div className="text-[10px] uppercase tracking-wider text-muted-foreground/60 font-semibold">Recents</div>
        {loading ? <div className="py-3 text-center text-muted-foreground flex items-center justify-center gap-1"><Loader2 className="size-3 animate-spin" /> Loading…</div>
          : error ? <div className="py-2 text-rose-300">Can't read recents: {error}</div>
          : sorted.length === 0 ? <div className="py-2 text-muted-foreground">No recent projects.</div>
          : sorted.map((p) => (
            <div key={p.path} className={cn("rounded-md border px-2 py-1.5", selected === p.path ? "border-violet-500/40 bg-violet-500/10" : "border-border/40", p.missing && "opacity-60")}>
              <button onClick={() => void onOpen(p.path)} className="w-full text-left flex items-center gap-1.5" title={p.path}><FolderOpen className="size-3.5 text-amber-300 shrink-0" /><span className="font-medium truncate">{p.name}</span><Badge variant="outline" className="text-[8px] h-3.5 px-1">{p.kind}</Badge>{p.missing && <Badge variant="outline" className="text-[8px] h-3.5 px-1 text-rose-300 border-rose-500/30">missing</Badge>}</button>
              <div className="font-mono text-[10px] text-muted-foreground truncate" title={p.path}>{p.path}</div>
              <div className="flex items-center gap-1 mt-1"><Button variant="ghost" size="sm" className="h-5 px-1 text-[10px]" onClick={() => void onOpen(p.path)}><ExternalLink className="size-3" /> open</Button><Button variant="ghost" size="sm" className="h-5 px-1 text-[10px]" onClick={() => void onIsolated(p.path)} title="Open in an isolated worktree"><GitBranch className="size-3" /> isolated</Button><Button variant="ghost" size="sm" className="h-5 px-1 text-[10px] text-rose-300" onClick={() => void onForget(p.path)} title="Forget"><Trash2 className="size-3" /></Button></div>
            </div>
          ))}
      </div>

      <div className="space-y-1.5 border-t border-border/40 pt-2"><div className="text-[10px] uppercase tracking-wider text-muted-foreground/60 font-semibold flex items-center gap-1"><FolderPlus className="size-3" /> Create</div><Input value={createName} onChange={(e) => setCreateName(e.target.value)} placeholder="project name" className="h-7 text-xs" /><div className="flex gap-1">{(["node", "flutter", "react-native"] as const).map((k) => <button key={k} onClick={() => setCreateKind(k)} className={cn("px-2 py-0.5 rounded text-[10px] border", createKind === k ? "bg-violet-500/15 border-violet-500/40 text-amber-100" : "border-border/40 text-muted-foreground")}>{k}</button>)}</div><Button size="sm" className="h-7 w-full" disabled={!createName.trim()} onClick={() => void onCreate()}>Create project</Button></div>
      <div className="space-y-1.5 border-t border-border/40 pt-2"><div className="text-[10px] uppercase tracking-wider text-muted-foreground/60 font-semibold flex items-center gap-1"><FolderGit2 className="size-3" /> Clone</div><Input value={cloneUrl} onChange={(e) => setCloneUrl(e.target.value)} placeholder="git url" className="h-7 text-xs" /><Input value={cloneName} onChange={(e) => setCloneName(e.target.value)} placeholder="name (optional)" className="h-7 text-xs" /><Button size="sm" className="h-7 w-full" disabled={!cloneUrl.trim()} onClick={() => void onClone()}>Clone repo</Button></div>
      <div className="space-y-1.5 border-t border-border/40 pt-2"><div className="text-[10px] uppercase tracking-wider text-muted-foreground/60 font-semibold flex items-center gap-1"><FolderOpen className="size-3" /> Open</div><Input value={openPath} onChange={(e) => setOpenPath(e.target.value)} placeholder="absolute folder path" className="h-7 text-xs" /><Button size="sm" className="h-7 w-full" disabled={!openPath.trim()} onClick={() => void onOpen(openPath.trim())}>Open project</Button><Button size="sm" variant="outline" className="h-7 w-full" onClick={() => void pickFolder()}><FolderOpen className="size-3 mr-1" /> Pick folder…</Button></div>
      <div className="space-y-1.5 border-t border-border/40 pt-2"><div className="text-[10px] uppercase tracking-wider text-muted-foreground/60 font-semibold">Relocate recent</div><Input value={relocateOld} onChange={(e) => setRelocateOld(e.target.value)} placeholder="old path" className="h-7 text-xs" /><Input value={relocateNew} onChange={(e) => setRelocateNew(e.target.value)} placeholder="new (existing) folder" className="h-7 text-xs" /><Button size="sm" className="h-7 w-full" disabled={!relocateOld.trim() || !relocateNew.trim()} onClick={() => void onRelocate()}>Relocate</Button></div>

      {selected && (
        <div className="space-y-1.5 border-t border-border/40 pt-2">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground/60 font-semibold flex items-center gap-1"><FolderTree className="size-3" /> Routes &amp; apps</div><div className="font-mono text-[10px] text-muted-foreground truncate" title={selected}>{selected}</div>
          <div className="flex flex-wrap gap-1"><Button variant="ghost" size="sm" className="h-5 px-1 text-[10px]" onClick={() => void loadDetails(selected)}>scan</Button><Button variant="ghost" size="sm" className="h-5 px-1 text-[10px]" onClick={() => void onFrameworkRoutes("flutter")}>flutter</Button><Button variant="ghost" size="sm" className="h-5 px-1 text-[10px]" onClick={() => void onFrameworkRoutes("react-native")}>react-native</Button><Button variant="ghost" size="sm" className="h-5 px-1 text-[10px]" onClick={() => void onDetectPreview()}>detect preview</Button></div>
          {routesLoading ? <div className="py-2 text-center text-muted-foreground flex items-center justify-center gap-1"><Loader2 className="size-3 animate-spin" /> scanning…</div> : <>
            <div className="text-[10px] text-muted-foreground flex items-center gap-1"><AppWindow className="size-3" /> apps {apps.length}</div>{apps.map((a) => <div key={a.path} className="font-mono text-[10px] truncate" title={a.path}><ChevronRight className="inline size-3" /> {a.name} ({a.kind})</div>)}
            <div className="text-[10px] text-muted-foreground flex items-center gap-1"><FolderTree className="size-3" /> routes {routes.length}</div>{routes.slice(0, 50).map((r, i) => <div key={i} className="font-mono text-[10px] truncate" title={`${r.routePath} → ${r.filePath}`}><ChevronRight className="inline size-3" /> {r.routePath}</div>)}{routes.length === 0 && apps.length === 0 && <div className="text-[10px] text-muted-foreground">No routes/apps detected.</div>}
          </>}
          <div className="space-y-1 border-t border-border/40 pt-1.5"><div className="flex gap-1"><Input value={childName} onChange={(e) => setChildName(e.target.value)} placeholder="child name" className="h-7 text-xs" /><Button variant="ghost" size="sm" className="h-7" onClick={() => void onNewChildLocation()}>where?</Button></div>{childLocation && <div className="font-mono text-[10px] truncate" title={childLocation}>{childLocation}</div>}</div>
        </div>
      )}
    </div>
  );
}
