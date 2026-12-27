import { useState, type ReactNode } from "react";
import { HistoryIcon, MemoryIcon, NewChatIcon, PencilIcon, SettingsIcon, ShieldIcon, SparkIcon, TrashIcon } from "./Icons";
import type { Conversation } from "../types";

export type View = "chat" | "memory" | "profile" | "settings" | "plugins" | "search-history";

interface Props {
  conversations: Conversation[];
  activeId: string | null;
  onSelect: (id: string) => void;
  onNewChat: () => void;
  onRename: (id: string, title: string) => void;
  onDelete: (id: string) => void;
  view: View;
  onChangeView: (v: View) => void;
  userName: string;
  isOpen: boolean;
  onClose: () => void;
  userEmail: string;
  avatarUrl: string | null;
  emailVerified: boolean;
  isAdmin: boolean;
  onOpenAdmin: () => void;
  onSwitchAccount: () => Promise<void>;
  onLogout: () => Promise<void>;
}

function NavRow({ icon, label, active, onClick }: { icon: ReactNode; label: string; active?: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      aria-current={active ? "page" : undefined}
      className={`nav-item w-full flex items-center gap-3 px-3 py-2 rounded-lg text-sm transition-colors ${
        active ? "bg-white/10 text-base-50" : "text-base-50/70 hover:bg-white/5 hover:text-base-50"
      }`}
    >
      <span className="text-base-50/70">{icon}</span>
      {label}
    </button>
  );
}

export function Sidebar({
  conversations,
  activeId,
  onSelect,
  onNewChat,
  onRename,
  onDelete,
  view,
  onChangeView,
  userName,
  isOpen,
  onClose,
  userEmail,
  avatarUrl,
  emailVerified,
  isAdmin,
  onOpenAdmin,
  onSwitchAccount,
  onLogout,
}: Props) {
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftTitle, setDraftTitle] = useState("");
  const [accountMenuOpen, setAccountMenuOpen] = useState(false);

  const startRename = (id: string, current: string) => {
    setEditingId(id);
    setDraftTitle(current);
  };

  const commitRename = () => {
    if (editingId) onRename(editingId, draftTitle);
    setEditingId(null);
  };

  const sorted = [...conversations].sort((a, b) => b.updatedAt - a.updatedAt);

  return (
    <>
      {isOpen && <div className="fixed inset-0 bg-black/65 backdrop-blur-sm z-40 sm:hidden" onClick={onClose} />}
      <aside
        className={`app-sidebar fixed sm:static z-50 sm:z-auto top-0 left-0 h-dvh sm:h-full w-[280px] sm:w-[252px] shrink-0 border-r border-white/[0.075] flex flex-col transition-transform duration-200 ${
          isOpen ? "translate-x-0" : "-translate-x-full sm:translate-x-0"
        }`}
      >
        <div className="px-5 pt-5 pb-5 flex items-center gap-3">
          <img src="/logo-mark.png" alt="Nexora" className="w-9 h-9 object-contain" />
          <span className="font-display font-semibold text-[15px] tracking-[0.04em] text-base-50">
            NEXORA <span className="text-base-50/45 font-normal">AI</span>
          </span>
        </div>

        <nav className="px-3 space-y-1">
          <NavRow
            icon={<NewChatIcon />}
            label="New chat"
            active={view === "chat" && !activeId}
            onClick={() => {
              onNewChat();
              onChangeView("chat");
              onClose();
            }}
          />
          <NavRow
            icon={<SparkIcon />}
            label="Plugins"
            active={view === "plugins"}
            onClick={() => {
              onChangeView("plugins");
              onClose();
            }}
          />
        </nav>

        <p className="px-5 pt-7 pb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-base-50/35">Workspace</p>

        <nav className="px-3 space-y-1">
          <NavRow
            icon={<MemoryIcon />}
            label="Memory"
            active={view === "memory"}
            onClick={() => {
              onChangeView("memory");
              onClose();
            }}
          />
          <NavRow
            icon={<HistoryIcon />}
            label="Search history"
            active={view === "search-history"}
            onClick={() => {
              onChangeView("search-history");
              onClose();
            }}
          />
          <NavRow
            icon={<SettingsIcon />}
            label="Settings"
            active={view === "settings"}
            onClick={() => {
              onChangeView("settings");
              onClose();
            }}
          />
          {isAdmin && <NavRow icon={<ShieldIcon />} label="Admin dashboard" onClick={onOpenAdmin} />}
        </nav>

        <p className="px-5 pt-7 pb-2 text-[10px] font-semibold uppercase tracking-[0.16em] text-base-50/35">Recent chats</p>

        <div className="flex-1 overflow-y-auto px-2 space-y-0.5">
          {sorted.length === 0 && (
            <p className="text-xs text-base-50/35 px-3 py-2">Your conversations will appear here.</p>
          )}
          {sorted.map((c) => (
            <div
              key={c.id}
              className={`group flex items-center gap-1 rounded-lg px-3 py-2 cursor-pointer transition-colors ${
                c.id === activeId && view === "chat" ? "bg-white/10" : "hover:bg-white/5"
              }`}
              onClick={() => {
                onSelect(c.id);
                onChangeView("chat");
                onClose();
              }}
            >
              {editingId === c.id ? (
                <input
                  autoFocus
                  value={draftTitle}
                  onChange={(e) => setDraftTitle(e.target.value)}
                  onBlur={commitRename}
                  onKeyDown={(e) => e.key === "Enter" && commitRename()}
                  onClick={(e) => e.stopPropagation()}
                  className="flex-1 min-w-0 bg-surface-lighter text-sm text-base-50 rounded px-1.5 py-0.5 outline-none"
                />
              ) : (
                <span className="flex-1 text-sm text-base-50/85 truncate">{c.title}</span>
              )}

            <button
                onClick={(e) => {
                  e.stopPropagation();
                  startRename(c.id, c.title);
                }}
                className="opacity-0 group-hover:opacity-100 text-base-50/50 hover:text-base-50 p-1"
                title="Rename"
              >
                <PencilIcon width={14} height={14} />
              </button>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  if (confirm("Delete this conversation?")) onDelete(c.id);
                }}
                className="opacity-0 group-hover:opacity-100 text-base-50/50 hover:text-red-400 p-1"
                title="Delete"
              >
                <TrashIcon width={14} height={14} />
              </button>
            </div>
          ))}
        </div>

        <div className="relative p-2 border-t border-white/10">
          {accountMenuOpen && <div className="absolute bottom-[calc(100%+8px)] left-2 right-2 rounded-2xl border border-white/10 bg-surface shadow-card p-2 z-20">
            <div className="px-3 py-2 border-b border-white/5 mb-1">
              <p className="text-sm text-base-50 font-medium truncate">{userName || "You"}</p>
              <p className="text-xs text-base-50/45 truncate mt-0.5">{userEmail}</p>
              <p className={`text-[10px] mt-1 ${emailVerified ? "text-emerald-400" : "text-amber-300"}`}>{emailVerified ? "Verified account" : "Email verification required"}</p>
            </div>
            <button onClick={() => { onChangeView("profile"); setAccountMenuOpen(false); onClose(); }} className="w-full text-left rounded-lg px-3 py-2 text-sm text-base-50/75 hover:bg-white/5">Account settings</button>
            <button onClick={() => { if (confirm("Switch accounts? Your Nexora data is saved to your current account.")) void onSwitchAccount(); setAccountMenuOpen(false); }} className="w-full text-left rounded-lg px-3 py-2 text-sm text-base-50/75 hover:bg-white/5">Switch account</button>
            <button onClick={() => { if (confirm("Log out of Nexora?")) void onLogout(); setAccountMenuOpen(false); }} className="w-full text-left rounded-lg px-3 py-2 text-sm text-red-300 hover:bg-red-500/10">Log out</button>
          </div>}
          <button
            aria-expanded={accountMenuOpen}
            onClick={() => setAccountMenuOpen((open) => !open)}
            className={`w-full flex items-center gap-3 rounded-xl px-3 py-2.5 text-left transition-colors ${
              view === "profile" ? "bg-white/10" : "hover:bg-white/5"
            }`}
          >
            <span className="w-8 h-8 rounded-full accent-gradient text-onaccent flex items-center justify-center text-xs font-semibold shrink-0 overflow-hidden">
              {avatarUrl ? <img src={avatarUrl} alt="" className="w-full h-full object-cover" /> : (userName.slice(0, 2) || "U").toUpperCase()}
            </span>
            <span className="min-w-0">
              <span className="block text-sm text-base-50 truncate">{userName || "You"}</span>
              <span className="block text-[11px] text-base-50/40 truncate">{userEmail}</span>
            </span>
          </button>
        </div>
      </aside>
    </>
  );
}
