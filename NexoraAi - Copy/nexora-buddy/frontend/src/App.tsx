import { useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { Sidebar, type View } from "./components/Sidebar";
import { TopBar } from "./components/TopBar";
import { ChatView } from "./components/ChatView";
import { WelcomeScreen } from "./components/WelcomeScreen";
import { SettingsShell } from "./components/SettingsShell";
import { ChatInput } from "./components/ChatInput";
import { MemoryPanel } from "./components/MemoryPanel";
import { ProfilePage } from "./components/ProfilePage";
import { SettingsPanel } from "./components/SettingsPanel";
import { LockScreen } from "./components/LockScreen";
import { PluginsPanel } from "./components/PluginsPanel";
import { SearchHistoryPanel } from "./components/SearchHistoryPanel";
import { useChats } from "./hooks/useChats";
import { useMemories } from "./hooks/useMemories";
import { useSettings } from "./hooks/useSettings";
import { useSpeech } from "./hooks/useSpeech";
import { usePlugins } from "./hooks/usePlugins";
import { API_URL } from "./constants";
import { AuthScreen, AuthLoadingScreen, AuthSetupScreen } from "./auth/AuthScreen";
import { useAuth } from "./auth/AuthProvider";
import { WorkspaceProvider, useWorkspaceSyncError } from "./workspace/WorkspaceProvider";
import { useProfile } from "./hooks/useProfile";
import { getAuthHeaders } from "./lib/supabase";
import { AdminPage } from "./admin/AdminPage";
import { verifyAdminAccess } from "./admin/api";
import type { BuddyMode, ChatMessage, Conversation, MemoryEntry, Settings } from "./types";
import type { FilePayload } from "./utils/uploads";
import { ACCENT_COLORS } from "./constants";

const FONT_SIZE_CLASS: Record<string, string> = {
  sm: "text-[13px]",
  md: "text-[15px]",
  lg: "text-[17px]",
};

function readLegacyBrowserData() {
  const read = (key: string): unknown => {
    try { const stored = window.localStorage.getItem(key); return stored ? JSON.parse(stored) : null; }
    catch { return null; }
  };
  return {
    conversations: read("nexora-conversations"),
    activeId: read("nexora-active-chat"),
    memories: read("nexora-memories"),
    settings: read("nexora-settings"),
    plugins: read("nexora-plugins"),
  };
}

function hasLegacyBrowserData() {
  const legacy = readLegacyBrowserData();
  return (Array.isArray(legacy.conversations) && legacy.conversations.length > 0)
    || (Array.isArray(legacy.memories) && legacy.memories.length > 0)
    || Boolean(legacy.settings || legacy.plugins);
}

export default function App() {
  const auth = useAuth();

  if (!auth.configured) return <AuthSetupScreen />;
  if (auth.loading) return <AuthLoadingScreen />;
  if (auth.passwordRecovery) return <AuthScreen mode="recovery" onRecoveryComplete={auth.clearPasswordRecovery} />;
  if (!auth.user) return <AuthScreen />;
  if (!auth.user.email_confirmed_at && !auth.user.confirmed_at) {
    return <AuthScreen mode="verify" verificationEmail={auth.user.email || ""} />;
  }
  if (window.location.pathname === "/admin" || window.location.pathname.startsWith("/admin/")) return <AdminPage />;

  return <WorkspaceProvider key={auth.user.id} userId={auth.user.id}><AssistantApp user={auth.user} /></WorkspaceProvider>;
}

function AssistantApp({ user }: { user: User }) {
  const auth = useAuth();
  const profile = useProfile(user);
  const workspaceSyncError = useWorkspaceSyncError();
  const {
    conversations,
    activeConversation,
    activeId,
    setActiveId,
    createConversation,
    deleteConversation,
    renameConversation,
    setConversationMode,
    addMessage,
    updateMessage,
    clearAllHistory,
    setConversations,
  } = useChats();

  const { memories, setMemories, addMemory, updateMemory, deleteMemory, clearMemories } = useMemories();
  const { settings, updateSettings } = useSettings();
  const plugins = usePlugins();
  const speech = useSpeech();

  const [view, setView] = useState<View>("chat");
  const [isThinking, setIsThinking] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [unlocked, setUnlocked] = useState(false);
  const [legacyDataAvailable, setLegacyDataAvailable] = useState(hasLegacyBrowserData);
  const [isAdmin, setIsAdmin] = useState(false);
  // Mode chosen before a conversation exists (the welcome screen has no chat yet)
  const [pendingMode, setPendingMode] = useState<BuddyMode>("friendly");

  useEffect(() => {
    let current = true;
    void verifyAdminAccess().then(() => {
      if (current) setIsAdmin(true);
    }).catch(() => {
      if (current) setIsAdmin(false);
    });
    return () => { current = false; };
  }, [user.id]);

  // The Profile page's display name wins if the user set one; otherwise
  // fall back to a "Name" memory entry the buddy may have picked up in chat.
  const userName =
    profile.profile.displayName || settings.displayName || memories.find((m) => m.label.toLowerCase() === "name")?.value || "";

  const saveProfileName = async (displayName: string) => {
    await profile.updateDisplayName(displayName);
    updateSettings({ displayName });
  };

  const signOut = async () => {
    try { await auth.signOut(); }
    catch (error) { setError(error instanceof Error ? error.message : "Could not log out. Try again."); }
  };

  const importLegacyData = () => {
    const legacy = readLegacyBrowserData();
    const oldConversations = Array.isArray(legacy.conversations)
      ? legacy.conversations.filter((item): item is Conversation => Boolean(item && typeof item.id === "string" && Array.isArray(item.messages)))
      : [];
    const oldMemories = Array.isArray(legacy.memories)
      ? legacy.memories.filter((item): item is MemoryEntry => Boolean(item && typeof item.id === "string" && typeof item.label === "string" && typeof item.value === "string"))
      : [];
    const count = oldConversations.length + oldMemories.length;
    if (!confirm(`Copy ${oldConversations.length} conversations and ${oldMemories.length} memories from this browser into ${user.email || "this Nexora account"}? Import only if these browser data belong to you. Existing account data will be kept.`)) return;

    setConversations((current) => {
      const ids = new Set(current.map((item) => item.id));
      return [...oldConversations.filter((item) => !ids.has(item.id)), ...current];
    });
    setMemories((current) => {
      const ids = new Set(current.map((item) => item.id));
      return [...oldMemories.filter((item) => !ids.has(item.id)), ...current];
    });
    if (typeof legacy.activeId === "string" && oldConversations.some((item) => item.id === legacy.activeId)) {
      setActiveId((current) => current || legacy.activeId as string);
    }

    if (legacy.settings && typeof legacy.settings === "object" && !Array.isArray(legacy.settings)) {
      const old = legacy.settings as Partial<Settings>;
      const imported: Partial<Settings> = {};
      if (["dark", "light", "system"].includes(old.theme || "")) imported.theme = old.theme;
      if (["sm", "md", "lg"].includes(old.fontSize || "")) imported.fontSize = old.fontSize;
      if (typeof old.personality === "string") imported.personality = old.personality.slice(0, 2000);
      if (typeof old.voiceInputEnabled === "boolean") imported.voiceInputEnabled = old.voiceInputEnabled;
      if (typeof old.voiceOutputEnabled === "boolean") imported.voiceOutputEnabled = old.voiceOutputEnabled;
      if (typeof old.voiceRate === "number" && old.voiceRate >= 0.5 && old.voiceRate <= 1.5) imported.voiceRate = old.voiceRate;
      if (typeof old.voiceURI === "string") imported.voiceURI = old.voiceURI;
      if (typeof old.displayName === "string") imported.displayName = old.displayName.slice(0, 80);
      if (ACCENT_COLORS.some((color) => color.id === old.accentColor)) imported.accentColor = old.accentColor;
      if (old.passcode && typeof old.passcode.enabled === "boolean") imported.passcode = old.passcode;
      updateSettings(imported);
    }

    if (legacy.plugins && typeof legacy.plugins === "object" && !Array.isArray(legacy.plugins)) {
      const old = legacy.plugins as Record<string, unknown>;
      plugins.replace({
        "image-analysis": typeof old["image-analysis"] === "boolean" ? old["image-analysis"] : true,
        "document-analysis": typeof old["document-analysis"] === "boolean" ? old["document-analysis"] : true,
        "memory-context": typeof old["memory-context"] === "boolean" ? old["memory-context"] : true,
      });
    }
    setLegacyDataAvailable(false);
    setError(null);
    if (count === 0) setError("No legacy conversations or memories were found. Any saved settings and plugin choices were imported.");
  };

  const ensureConversation = () => {
    if (activeConversation) return activeConversation.id;
    return createConversation(pendingMode);
  };

  const sendMessage = async (text: string, attachments: FilePayload[] = []) => {
    const convoId = ensureConversation();
    setError(null);

    const userMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: "user",
      content: text,
      createdAt: Date.now(),
      attachments: attachments.map(({ name, mimeType, size, uploadId }) => ({ name, mimeType, size, uploadId })),
    };
    addMessage(convoId, userMessage);

    const convo = conversations.find((c) => c.id === convoId) || activeConversation;
    const mode = convo?.mode || pendingMode;
    const history = [...(convo?.messages || []), userMessage];

    const assistantMessage: ChatMessage = {
      id: crypto.randomUUID(),
      role: "assistant",
      content: "",
      createdAt: Date.now(),
    };

    setIsThinking(true);
    const requestController = new AbortController();
    const requestTimeout = window.setTimeout(() => requestController.abort(), 120_000);

    try {
      const response = await fetch(`${API_URL}/api/chat/stream`, {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(await getAuthHeaders()) },
        signal: requestController.signal,
        body: JSON.stringify({
          messages: history.map((m) => ({
            role: m.role,
            content: m.content,
            ...(m.attachments?.length ? {
              attachments: m.id === userMessage.id
                ? attachments.map(({ name, mimeType, size, uploadId }) => ({ name, mimeType, size, uploadId }))
                : m.attachments,
            } : {}),
          })),
          mode,
          memories: plugins.state["memory-context"] ? memories : [],
          userName,
          personality: settings.personality,
        }),
      });

      if (!response.ok) {
        const body = await response.text().catch(() => "");
        let result: { error?: string } | null = null;
        try { result = JSON.parse(body); } catch { /* use status text below */ }
        throw new Error(result?.error || `The chat request failed (HTTP ${response.status}).`);
      }
      if (!response.body) throw new Error("The backend did not return a response stream. Check the backend connection and retry.");

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = "";
      let fullText = "";
      let streamError: string | null = null;
      let assistantStarted = false;

      const handleEvent = (event: string) => {
        const data = event.split(/\r?\n/).filter((line) => line.startsWith("data:"))
          .map((line) => line.slice(5).trimStart()).join("\n");
        if (!data) return;
        try {
          const payload = JSON.parse(data);
          if (payload.delta) {
            if (!assistantStarted) {
              addMessage(convoId, assistantMessage);
              assistantStarted = true;
              setIsThinking(false);
            }
            fullText += payload.delta;
            updateMessage(convoId, assistantMessage.id, fullText);
          }
          if (payload.error) streamError = payload.error;
        } catch {
          streamError = "The backend returned an invalid response stream. Retry the message.";
        }
      };

      while (true) {
        const { value, done } = await reader.read();
        if (done) {
          buffer += decoder.decode();
          break;
        }
        buffer += decoder.decode(value, { stream: true });
        const events = buffer.split(/\r?\n\r?\n/);
        buffer = events.pop() || "";
        events.forEach(handleEvent);
      }
      if (buffer.trim()) handleEvent(buffer);

      if (streamError) throw new Error(streamError);
      if (!fullText.trim()) throw new Error("The AI provider returned an empty answer. Try sending the message again.");

      if (settings.voiceOutputEnabled && fullText) {
        speech.speak(fullText, settings.voiceRate, settings.voiceURI);
      }
    } catch (err) {
      console.error("Chat request failed:", err instanceof Error ? err.message : "Unknown error");
      setIsThinking(false);
      const message = err instanceof Error ? err.message : "";
      setError(err instanceof DOMException && err.name === "AbortError"
        ? "The AI request timed out. Check the backend connection and try again."
        : message.toLowerCase() === "failed to fetch"
          ? "Couldn't reach the AI backend. Check that it is running and that its allowed website origin matches this page."
          : message || "Couldn't get a reply. Check the backend connection and try again.");
    } finally {
      window.clearTimeout(requestTimeout);
    }
  };

  const handleMicToggle = () => {
    if (speech.isListening) {
      speech.stopListening();
    } else {
      speech.startListening();
    }
  };

  const handlePickExample = (prompt: string) => {
    sendMessage(prompt);
  };

  const handleClearConversation = () => {
    if (!activeConversation) return;
    if (!confirm("Clear this conversation?")) return;
    deleteConversation(activeConversation.id);
    setError(null);
  };

  const changeView = (nextView: View) => {
    setError(null);
    setView(nextView);
  };

  const fontClass = FONT_SIZE_CLASS[settings.fontSize] || FONT_SIZE_CLASS.md;

  if (settings.passcode.enabled && settings.passcode.hash && !unlocked) {
    return <LockScreen hash={settings.passcode.hash} onUnlock={() => setUnlocked(true)} />;
  }

  const currentMode = activeConversation?.mode ?? pendingMode;
  const hasMessages = Boolean(activeConversation?.messages.length);

  const input = (
    <ChatInput
      onSend={sendMessage}
      disabled={isThinking}
      voiceSupported={settings.voiceInputEnabled && speech.speechRecognitionSupported}
      isListening={speech.isListening}
      onToggleListening={handleMicToggle}
      liveTranscript={speech.isListening ? speech.transcript : undefined}
      mode={currentMode}
      onModeChange={(mode) =>
        activeConversation ? setConversationMode(activeConversation.id, mode) : setPendingMode(mode)
      }
      autoFocus
      imageAnalysisEnabled={plugins.state["image-analysis"]}
      documentAnalysisEnabled={plugins.state["document-analysis"]}
    />
  );

  const primaryView = view === "chat" || view === "plugins" || view === "search-history";
  const pageTitle = view === "plugins" ? "Plugins" : view === "search-history" ? "Search history" : hasMessages ? activeConversation!.title : "Nexora";

  return (
    <div className={`flex h-dvh min-h-0 w-full overflow-hidden bg-base-900 ${fontClass} font-body`}>
      {primaryView && (
        <Sidebar
          conversations={conversations}
          activeId={activeId}
          onSelect={setActiveId}
          onNewChat={() => { setError(null); setActiveId(null); }}
          onRename={renameConversation}
          onDelete={deleteConversation}
          view={view}
          onChangeView={changeView}
          userName={userName}
          userEmail={user.email || ""}
          avatarUrl={profile.profile.avatarUrl}
          emailVerified={Boolean(user.email_confirmed_at || user.confirmed_at)}
          isAdmin={isAdmin}
          onOpenAdmin={() => window.location.assign("/admin")}
          onSwitchAccount={signOut}
          onLogout={signOut}
          isOpen={sidebarOpen}
          onClose={() => setSidebarOpen(false)}
        />
      )}

      {primaryView ? (
        <main className="app-main flex-1 flex flex-col min-w-0 min-h-0">
          <TopBar
            title={pageTitle}
            onClear={view === "chat" ? handleClearConversation : () => {}}
            onOpenSidebar={() => setSidebarOpen(true)}
            hasMessages={view === "chat" && hasMessages}
          />

          {view === "chat" && error && (
            <div className="mx-4 mb-2 sm:mx-auto sm:max-w-3xl w-auto px-4 py-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-300 text-sm">
              {error}
            </div>
          )}

          {workspaceSyncError && <div role="status" className="mx-4 mb-2 sm:mx-auto sm:max-w-3xl w-auto px-4 py-2.5 rounded-xl bg-amber-500/10 border border-amber-500/20 text-amber-200 text-xs">{workspaceSyncError}</div>}

          {view === "chat" && (hasMessages || isThinking) ? (
            <>
              <ChatView
                messages={activeConversation?.messages || []}
                isThinking={isThinking}
                onSpeak={(text) => speech.speak(text, settings.voiceRate, settings.voiceURI)}
                canSpeak={speech.speechSynthesisSupported}
              />
              <div className="shrink-0 px-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] pt-2 sm:px-6 sm:pb-4">{input}</div>
            </>
          ) : view === "chat" ? (
            <WelcomeScreen onPick={handlePickExample} userName={userName}>
              {input}
            </WelcomeScreen>
          ) : view === "plugins" ? (
            <PluginsPanel state={plugins.state} onToggle={plugins.toggle} />
          ) : view === "search-history" ? (
            <SearchHistoryPanel />
          ) : (
            null
          )}
        </main>
      ) : (
        <SettingsShell view={view} onChangeView={changeView}>
          {view === "memory" && (
            <MemoryPanel
              memories={memories}
              onAdd={addMemory}
              onUpdate={updateMemory}
              onDelete={deleteMemory}
              onClearAll={clearMemories}
            />
          )}
          {view === "profile" && <ProfilePage
            settings={settings}
            onUpdate={updateSettings}
            user={user}
            profile={profile.profile}
            profileLoading={profile.loading}
            profileError={profile.error}
            onSaveName={saveProfileName}
            onSaveUsername={profile.updateUsername}
            onUploadAvatar={profile.uploadAvatar}
            onRemoveAvatar={profile.removeAvatar}
            onSignOut={signOut}
          />}
          {view === "settings" && (
            <SettingsPanel
              settings={settings}
              onUpdate={updateSettings}
              onClearMemories={clearMemories}
              onClearHistory={clearAllHistory}
              voiceInputSupported={speech.speechRecognitionSupported}
              voiceOutputSupported={speech.speechSynthesisSupported}
              voices={speech.voices}
              onPreviewVoice={(voiceURI) => speech.speak("Hello, this is a preview of your selected Nexora voice.", settings.voiceRate, voiceURI)}
              hasLegacyData={legacyDataAvailable}
              onImportLegacyData={importLegacyData}
            />
          )}
        </SettingsShell>
      )}
    </div>
  );
}
