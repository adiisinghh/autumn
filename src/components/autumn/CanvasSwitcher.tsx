// Autumn — Canvas Switcher dialog.
// Lists all saved canvases from the DB, lets the user load or delete them,
// shows the current canvas's save status, and offers canvas presets.

"use client";

import { useEffect, useState } from "react";
import { useAutumnStore } from "@/lib/autumn/store";
import type { CanvasPreset } from "@/lib/autumn/types";
import { api } from "@/lib/autumn/bridge";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ScrollArea } from "@/components/ui/scroll-area";
import {
  FolderOpen,
  Trash2,
  Clock,
  FileBox,
  Loader2,
  Plus,
  Copy,
  Users,
  UserPlus,
  LayoutGrid,
} from "lucide-react";
import { formatDistanceToNow } from "date-fns";
import { cn } from "@/lib/utils";

interface SavedCanvas {
  id: string;
  name: string;
  updatedAt: string;
  createdAt: string;
}

interface ProjectRoute {
  routePath: string;
  filePath: string;
}

interface RecentProject {
  path: string;
  name: string;
  kind?: string;
  missing?: boolean;
}

const CANVAS_PRESETS: CanvasPreset[] = [
  {
    id: "empty",
    name: "Empty Canvas",
    description: "Start fresh with a blank workspace.",
    icon: LayoutGrid,
    nodeCount: 0,
  },
  {
    id: "pair",
    name: "Pair Programming",
    description: "Two connected agents for collaborative coding.",
    icon: UserPlus,
    nodeCount: 2,
  },
  {
    id: "full-team",
    name: "Full Team",
    description: "4 agents, screen preview, and a sticky note.",
    icon: Users,
    nodeCount: 6,
  },
];

export function CanvasSwitcher({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
}) {
  const loadCanvas = useAutumnStore((s) => s.loadCanvas);
  const resetCanvas = useAutumnStore((s) => s.resetCanvas);
  const duplicateCanvas = useAutumnStore((s) => s.duplicateCanvas);
  const currentId = useAutumnStore((s) => s.canvasId);
  const createCanvasFromPreset = useAutumnStore((s) => s.createCanvasFromPreset);

  const [list, setList] = useState<SavedCanvas[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Wave-5.2: the project's routes (read out of the sources) + a project picker.
  const [projects, setProjects] = useState<RecentProject[]>([]);
  const [projectPath, setProjectPath] = useState<string>("");
  const [routes, setRoutes] = useState<ProjectRoute[]>([]);
  const [routesLoading, setRoutesLoading] = useState(false);
  const [routesError, setRoutesError] = useState<string | null>(null);

  const refresh = async () => {
    setLoading(true);
    setError(null);
    try {
      const j = await api.canvas.load<{ canvases?: SavedCanvas[] }>();
      setList(j.canvases ?? []);
    } catch (err) {
      setError(err instanceof Error ? err.message : "failed to list");
    } finally {
      setLoading(false);
    }
  };

  /** Read the recent projects + pick one; then read its routes. */
  const loadProjects = async () => {
    try {
      const r = await api.projects.recents();
      const recents = (r.recents ?? []).filter((p) => !p.missing);
      setProjects(recents);
      setProjectPath((cur) => cur || recents[0]?.path || "");
    } catch {
      setProjects([]);
    }
  };

  const scanRoutes = async (path: string) => {
    if (!path) { setRoutes([]); return; }
    setRoutesLoading(true);
    setRoutesError(null);
    try {
      const { routes } = await api.projects.scanRoutes({ path });
      setRoutes(routes ?? []);
    } catch (e) {
      setRoutes([]);
      setRoutesError(e instanceof Error ? e.message : String(e));
    } finally {
      setRoutesLoading(false);
    }
  };

  useEffect(() => {
    if (open) void refresh();
  }, [open]);

  useEffect(() => {
    if (open) void loadProjects();
  }, [open]);

  useEffect(() => {
    if (open) void scanRoutes(projectPath);
  }, [open, projectPath]);

  const handleLoad = async (id: string) => {
    await loadCanvas(id);
    onOpenChange(false);
  };

  const handleDelete = async (id: string) => {
    try {
      await api.canvas.remove(id);
      void refresh();
    } catch {
      /* ignore */
    }
  };

  const handleDuplicate = async (id: string) => {
    await duplicateCanvas(id);
    void refresh();
  };

  const handleNew = () => {
    resetCanvas();
    useAutumnStore.setState({
      canvasId: `canvas-${Date.now()}`,
      canvasName: "Untitled Canvas",
    });
    onOpenChange(false);
  };

  const handlePreset = (preset: typeof CANVAS_PRESETS[number]) => {
    createCanvasFromPreset(preset.name);
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg bg-card/95 backdrop-blur">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <FileBox className="size-4 text-amber-400" />
            Canvases
          </DialogTitle>
          <DialogDescription className="text-xs">
            Load a saved canvas, start from a preset, or delete old ones. Canvases
            are persisted in the local Autumn database.
          </DialogDescription>
        </DialogHeader>

        {/* Preset cards */}
        <div className="space-y-2">
          <div className="text-[10px] uppercase tracking-wider text-muted-foreground/60 font-medium">
            Quick-start presets
          </div>
          <div className="grid grid-cols-3 gap-2">
            {CANVAS_PRESETS.map((p) => (
              <button
                key={p.id}
                onClick={() => handlePreset(p)}
                className={cn(
                  "group rounded-lg border border-border/50 bg-muted/20 hover:bg-muted/40 hover:border-amber-500/30",
                  "flex flex-col items-center gap-1.5 p-3 transition-all text-center",
                )}
              >
                <div className="size-8 rounded-md bg-gradient-to-br from-violet-500/15 to-orange-500/10 border border-violet-500/20 flex items-center justify-center group-hover:border-amber-500/40 transition-colors">
                  <p.icon className="size-4 text-amber-400" />
                </div>
                <div className="text-xs font-medium leading-tight">{p.name}</div>
                <div className="text-[10px] text-muted-foreground/60 leading-tight line-clamp-2">{p.description}</div>
                <Badge variant="outline" className="text-[9px] h-4 px-1.5 mt-0.5 border-border/40">
                  {p.nodeCount} {p.nodeCount === 1 ? "node" : "nodes"}
                </Badge>
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-2 mb-2">
          <Button
            variant="outline"
            size="sm"
            className="gap-1.5 text-xs"
            onClick={handleNew}
          >
            <Plus className="size-3.5" />
            New canvas
          </Button>
          <Button
            variant="ghost"
            size="sm"
            className="gap-1.5 text-xs"
            onClick={() => void refresh()}
            disabled={loading}
          >
            {loading ? (
              <Loader2 className="size-3.5 animate-spin" />
            ) : (
              <Clock className="size-3.5" />
            )}
            Refresh
          </Button>
        </div>

        {error && (
          <div className="text-xs text-rose-400 bg-rose-500/10 border border-rose-500/20 rounded-md px-2 py-1.5">
            {error}
          </div>
        )}

        <ScrollArea className="h-[280px] rounded-md border border-border/40">
          {list.length === 0 && !loading ? (
            <div className="flex flex-col items-center justify-center h-full text-center p-6">
              <FileBox className="size-8 text-muted-foreground/30 mb-2" />
              <div className="text-sm text-muted-foreground">
                No saved canvases yet.
              </div>
              <div className="text-[10px] text-muted-foreground/60 mt-1">
                Click <strong>Save</strong> in the top bar to persist the
                current canvas.
              </div>
            </div>
          ) : (
            <div className="divide-y divide-border/30">
              {list.map((c) => (
                <div
                  key={c.id}
                  className="flex items-center gap-2 px-3 py-2.5 hover:bg-accent/30 transition-colors group"
                >
                  <div className="size-8 rounded-md bg-gradient-to-br from-violet-500/20 to-orange-500/10 border border-violet-500/20 flex items-center justify-center shrink-0">
                    <FileBox className="size-4 text-amber-400" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-medium truncate">{c.name}</div>
                    <div className="text-[10px] text-muted-foreground">
                      updated{" "}
                      {formatDistanceToNow(new Date(c.updatedAt), {
                        addSuffix: true,
                      })}
                    </div>
                  </div>
                  {c.id === currentId && (
                    <Badge
                      variant="outline"
                      className="text-[9px] h-5 px-1.5 border-emerald-500/30 text-emerald-400"
                    >
                      current
                    </Badge>
                  )}
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7 opacity-0 group-hover:opacity-100 transition-opacity"
                    onClick={() => void handleLoad(c.id)}
                    aria-label="Load canvas"
                  >
                    <FolderOpen className="size-3.5 text-amber-400" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7 opacity-0 group-hover:opacity-100 transition-opacity"
                    onClick={() => void handleDuplicate(c.id)}
                    aria-label="Duplicate canvas"
                  >
                    <Copy className="size-3.5 text-sky-400" />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-7 opacity-0 group-hover:opacity-100 transition-opacity hover:text-rose-400"
                    onClick={() => void handleDelete(c.id)}
                    aria-label="Delete canvas"
                  >
                    <Trash2 className="size-3.5" />
                  </Button>
                </div>
              ))}
            </div>
          )}
        </ScrollArea>

        {/* Wave-5.2: the project's routes (read out of the sources). */}
        <div className="mt-3 space-y-2">
          <div className="flex items-center gap-2">
            <FolderOpen className="size-3.5 text-amber-400" />
            <span className="text-[10px] uppercase tracking-wider text-muted-foreground/60 font-medium">Project routes</span>
            {routesLoading && <Loader2 className="size-3 animate-spin text-muted-foreground" />}
          </div>
          {projects.length === 0 ? (
            <div className="text-[11px] text-muted-foreground px-1">No project yet. Create, clone or open one, then its routes appear here.</div>
          ) : (
            <>
              <select
                value={projectPath}
                onChange={(e) => setProjectPath(e.target.value)}
                className="w-full h-7 rounded-md border border-border/50 bg-muted/20 px-2 text-[11px]"
                aria-label="Project"
              >
                {projects.map((p) => (
                  <option key={p.path} value={p.path}>{p.name}</option>
                ))}
              </select>
              {routesError ? (
                <div className="text-[11px] text-rose-400">{routesError}</div>
              ) : routesLoading ? (
                <div className="text-[11px] text-muted-foreground">Scanning routes…</div>
              ) : routes.length === 0 ? (
                <div className="text-[11px] text-muted-foreground">No routes detected in this project.</div>
              ) : (
                <ScrollArea className="h-[140px] rounded-md border border-border/40">
                  <div className="divide-y divide-border/30">
                    {routes.map((r, i) => (
                      <div key={`${r.routePath}:${r.filePath}:${i}`} className="px-2 py-1.5 hover:bg-accent/30">
                        <div className="font-mono text-[11px] truncate" title={r.routePath}>{r.routePath}</div>
                        <div className="font-mono text-[9px] text-muted-foreground truncate" title={r.filePath}>{r.filePath}</div>
                      </div>
                    ))}
                  </div>
                </ScrollArea>
              )}
            </>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
