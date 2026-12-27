import { FileIcon, ImageIcon, MemoryIcon, SparkIcon } from "./Icons";
import { PLUGINS, type PluginId, type PluginState } from "../hooks/usePlugins";

interface Props {
  state: PluginState;
  onToggle: (id: PluginId) => void;
}

const PLUGIN_ICONS = { image: ImageIcon, file: FileIcon, memory: MemoryIcon } as const;

export function PluginsPanel({ state, onToggle }: Props) {
  const enabledCount = PLUGINS.filter((plugin) => state[plugin.id]).length;
  return (
    <div className="flex-1 overflow-y-auto">
      <div className="mx-auto w-full max-w-5xl px-4 py-7 sm:px-8 sm:py-10">
        <div className="mb-8 flex flex-wrap items-end justify-between gap-4">
          <div>
            <p className="eyebrow mb-2">NEXORA EXTENSIONS</p>
            <h1 className="font-display text-3xl font-semibold tracking-tight text-base-50 sm:text-4xl">Plugins</h1>
            <p className="mt-2 max-w-xl text-sm leading-6 text-base-50/55">Add focused capabilities to your assistant. Connected plugins run through the AI features already configured for this workspace.</p>
          </div>
          <span className="rounded-full border border-white/10 bg-white/[0.035] px-3 py-1.5 text-xs text-base-50/55">{enabledCount} of {PLUGINS.length} enabled</span>
        </div>

        <div className="mb-4 flex items-center gap-2 text-xs font-medium uppercase tracking-[0.12em] text-base-50/40">
          <SparkIcon width={15} height={15} /> Available plugins
        </div>
        <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
          {PLUGINS.map((plugin) => {
            const Icon = PLUGIN_ICONS[plugin.icon];
            const enabled = state[plugin.id];
            return (
              <article key={plugin.id} className="feature-card flex min-h-[245px] flex-col rounded-2xl border border-white/[0.085] p-5 sm:p-6">
                <div className="mb-5 flex items-start justify-between gap-4">
                  <div className="flex h-11 w-11 items-center justify-center rounded-2xl bg-ember/10 text-ember"><Icon width={21} height={21} /></div>
                  <span className={`rounded-full px-2.5 py-1 text-[10px] font-semibold uppercase tracking-[0.1em] ${enabled ? "bg-emerald-400/10 text-emerald-300" : "bg-white/[0.06] text-base-50/40"}`}>
                    {enabled ? "Connected" : "Disabled"}
                  </span>
                </div>
                <p className="mb-1 text-[11px] uppercase tracking-[0.12em] text-base-50/35">{plugin.category}</p>
                <h2 className="text-base font-semibold text-base-50">{plugin.name}</h2>
                <p className="mt-2 text-sm leading-6 text-base-50/55">{plugin.description}</p>
                <div className="mt-auto flex items-center justify-between gap-3 pt-5">
                  <span className="min-w-0 text-[11px] leading-4 text-base-50/35">{plugin.details}</span>
                  <button type="button" role="switch" aria-checked={enabled} aria-label={`${enabled ? "Disable" : "Enable"} ${plugin.name}`} onClick={() => onToggle(plugin.id)} className={`relative h-7 w-12 shrink-0 rounded-full transition-colors ${enabled ? "bg-ember" : "bg-white/15"}`}>
                    <span className={`absolute top-1 h-5 w-5 rounded-full bg-white shadow transition-transform ${enabled ? "translate-x-6" : "translate-x-1"}`} />
                  </button>
                </div>
              </article>
            );
          })}
        </div>

        <div className="mt-6 rounded-2xl border border-dashed border-white/10 bg-white/[0.015] p-5 sm:p-6">
          <p className="text-sm font-medium text-base-50/80">More integrations, when they’re connected</p>
          <p className="mt-1 max-w-2xl text-sm leading-6 text-base-50/45">This catalog is registry-based, so new integrations can be added with their own connection flow, permissions, and AI tools. External services will appear here once their API and account authorization are configured.</p>
        </div>
      </div>
    </div>
  );
}
