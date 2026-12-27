import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode, type SetStateAction } from "react";
import type { Conversation, MemoryEntry, Settings } from "../types";
import { DEFAULT_SETTINGS } from "../constants";
import { DEFAULT_PLUGIN_STATE, type PluginState } from "../plugins/catalog";
import { supabase } from "../lib/supabase";
import { AuthErrorScreen, AuthLoadingScreen } from "../auth/AuthScreen";

export interface UserWorkspace {
  conversations: Conversation[];
  activeId: string | null;
  memories: MemoryEntry[];
  settings: Settings;
  plugins: PluginState;
}

const DEFAULT_WORKSPACE: UserWorkspace = {
  conversations: [],
  activeId: null,
  memories: [],
  settings: DEFAULT_SETTINGS,
  plugins: DEFAULT_PLUGIN_STATE,
};

function normalizeWorkspace(value: unknown): UserWorkspace {
  if (!value || typeof value !== "object" || Array.isArray(value)) return DEFAULT_WORKSPACE;
  const incoming = value as Partial<UserWorkspace>;
  return {
    ...DEFAULT_WORKSPACE,
    ...incoming,
    conversations: Array.isArray(incoming.conversations) ? incoming.conversations : [],
    memories: Array.isArray(incoming.memories) ? incoming.memories : [],
    settings: {
      ...DEFAULT_SETTINGS,
      ...(incoming.settings || {}),
      passcode: { ...DEFAULT_SETTINGS.passcode, ...(incoming.settings?.passcode || {}) },
    },
    plugins: { ...DEFAULT_PLUGIN_STATE, ...(incoming.plugins || {}) },
  };
}

interface WorkspaceContextValue {
  workspace: UserWorkspace;
  updateWorkspace: (updater: (previous: UserWorkspace) => UserWorkspace) => void;
  syncError: string | null;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

export function WorkspaceProvider({ userId, children }: { userId: string; children: ReactNode }) {
  const [workspace, setWorkspace] = useState<UserWorkspace>(DEFAULT_WORKSPACE);
  const [ready, setReady] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);

  useEffect(() => {
    let active = true;
    setReady(false);
    setLoadError(null);
    setSyncError(null);
    if (!supabase) {
      setLoadError("Supabase is not configured in this build.");
      setReady(true);
      return () => { active = false; };
    }

    void (async () => {
      const { data, error } = await supabase
        .from("user_workspaces")
        .select("data")
        .eq("user_id", userId)
        .maybeSingle();
      if (!active) return;
      if (error) {
        setLoadError(`The private workspace could not be loaded. Check that supabase/schema.sql has been applied. ${error.message}`);
        setReady(true);
        return;
      }
      setWorkspace(normalizeWorkspace(data?.data));
      setReady(true);
    })().catch((error: unknown) => {
      if (!active) return;
      setLoadError(error instanceof Error ? error.message : "The private workspace could not be loaded.");
      setReady(true);
    });

    return () => { active = false; };
  }, [userId, retry]);

  useEffect(() => {
    const client = supabase;
    if (!ready || loadError || !client) return;
    const timer = window.setTimeout(() => {
      void client.from("user_workspaces").upsert({
        user_id: userId,
        data: workspace,
        updated_at: new Date().toISOString(),
      }, { onConflict: "user_id" }).then(({ error }) => {
        if (error) setSyncError(`Workspace changes could not be saved. ${error.message}`);
        else setSyncError(null);
      });
    }, 650);
    return () => window.clearTimeout(timer);
  }, [workspace, ready, loadError, userId]);

  const updateWorkspace = useCallback((updater: (previous: UserWorkspace) => UserWorkspace) => {
    setWorkspace((previous) => updater(previous));
  }, []);
  const contextValue = useMemo(() => ({ workspace, updateWorkspace, syncError }), [workspace, updateWorkspace, syncError]);

  if (!ready) return <AuthLoadingScreen message="Loading your private conversations and settings…" />;
  if (loadError) return <AuthErrorScreen message={loadError} onRetry={() => setRetry((value) => value + 1)} />;

  return <WorkspaceContext.Provider value={contextValue}>{children}</WorkspaceContext.Provider>;
}

export function useWorkspaceSlice<K extends keyof UserWorkspace>(key: K): [UserWorkspace[K], (next: SetStateAction<UserWorkspace[K]>) => void] {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error("Workspace hooks must be used inside WorkspaceProvider.");
  const setSlice = useCallback((next: SetStateAction<UserWorkspace[K]>) => {
    context.updateWorkspace((previous) => ({
      ...previous,
      [key]: typeof next === "function"
        ? (next as (value: UserWorkspace[K]) => UserWorkspace[K])(previous[key])
        : next,
    }));
  }, [context.updateWorkspace, key]);
  return [context.workspace[key], setSlice];
}

export function useWorkspaceSyncError() {
  const context = useContext(WorkspaceContext);
  if (!context) throw new Error("useWorkspaceSyncError must be used inside WorkspaceProvider.");
  return context.syncError;
}
