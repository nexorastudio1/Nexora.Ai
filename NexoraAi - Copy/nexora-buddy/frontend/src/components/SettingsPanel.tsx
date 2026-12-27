import type { ReactNode } from "react";
import type { Settings } from "../types";

interface Props {
  settings: Settings;
  onUpdate: (partial: Partial<Settings>) => void;
  onClearMemories: () => void;
  onClearHistory: () => void;
  voiceInputSupported: boolean;
  voiceOutputSupported: boolean;
  voices: SpeechSynthesisVoice[];
  onPreviewVoice: (voiceURI: string) => void;
  hasLegacyData: boolean;
  onImportLegacyData: () => void;
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="bg-surface rounded-2xl border border-white/5 p-4 sm:p-5 mb-4">
      <p className="text-xs font-medium text-base-50/50 mb-3 uppercase tracking-wide">{title}</p>
      {children}
    </div>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between py-2">
      <span className="text-sm text-base-50/80">{label}</span>
      {children}
    </div>
  );
}

export function SettingsPanel({
  settings,
  onUpdate,
  onClearMemories,
  onClearHistory,
  voiceInputSupported,
  voiceOutputSupported,
  voices,
  onPreviewVoice,
  hasLegacyData,
  onImportLegacyData,
}: Props) {
  return (
    <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-8 sm:py-8 max-w-2xl mx-auto w-full">
      <h1 className="font-display text-xl font-bold text-base-50 mb-1">⚙️ Settings</h1>
      <p className="text-sm text-base-50/40 mb-6">
        Your name, app color, buddy personality, and passcode live on the Profile page.
      </p>

      <Section title="Appearance">
        <Row label="Theme">
          <div className="grid grid-cols-3 gap-1 bg-surface-light rounded-lg p-1">
            {(["dark", "light", "system"] as const).map((t) => (
              <button
                key={t}
                onClick={() => onUpdate({ theme: t })}
                className={`px-3 py-1 rounded-md text-xs capitalize transition-colors ${
                  settings.theme === t ? "bg-ember text-onaccent" : "text-base-50/60"
                }`}
              >
                {t}
              </button>
            ))}
          </div>
        </Row>
        <Row label="Font size">
          <div className="flex gap-1 bg-surface-light rounded-lg p-1">
            {(["sm", "md", "lg"] as const).map((size) => (
              <button
                key={size}
                onClick={() => onUpdate({ fontSize: size })}
                className={`px-3 py-1 rounded-md text-xs uppercase transition-colors ${
                  settings.fontSize === size ? "bg-ember text-onaccent" : "text-base-50/60"
                }`}
              >
                {size}
              </button>
            ))}
          </div>
        </Row>
      </Section>

      <Section title="Voice">
        <Row label="Voice input (microphone)">
          <input
            type="checkbox"
            checked={settings.voiceInputEnabled}
            disabled={!voiceInputSupported}
            onChange={(e) => onUpdate({ voiceInputEnabled: e.target.checked })}
            className="accent-ember w-4 h-4"
          />
        </Row>
        <Row label="Text-to-speech replies">
          <input
            type="checkbox"
            checked={settings.voiceOutputEnabled}
            disabled={!voiceOutputSupported}
            onChange={(e) => onUpdate({ voiceOutputEnabled: e.target.checked })}
            className="accent-ember w-4 h-4"
          />
        </Row>
        <Row label="Speech rate">
          <input
            type="range"
            min={0.5}
            max={1.5}
            step={0.1}
            value={settings.voiceRate}
            onChange={(e) => onUpdate({ voiceRate: parseFloat(e.target.value) })}
            className="accent-ember w-32"
          />
        </Row>
        <div className="mt-3 border-t border-white/5 pt-4">
          <label className="block text-xs text-base-50/60 mb-2" htmlFor="voice-selection">Available voice</label>
          <div className="flex gap-2">
            <select
              id="voice-selection"
              value={settings.voiceURI}
              disabled={!voiceOutputSupported || voices.length === 0}
              onChange={(event) => onUpdate({ voiceURI: event.target.value })}
              className="min-w-0 flex-1 bg-surface-light rounded-lg px-3 py-2 text-sm text-base-50 outline-none border border-transparent focus:border-ember/40 disabled:opacity-50"
            >
              <option value="">System default</option>
              {voices.map((voice) => <option key={voice.voiceURI} value={voice.voiceURI}>{voice.name} ({voice.lang}){voice.default ? " · default" : ""}</option>)}
            </select>
            <button
              type="button"
              disabled={!voiceOutputSupported}
              onClick={() => onPreviewVoice(settings.voiceURI)}
              className="shrink-0 rounded-lg bg-surface-light px-3 py-2 text-xs text-base-50/80 hover:bg-surface-lighter disabled:opacity-50"
            >Preview</button>
          </div>
          <p className="text-[11px] text-base-50/35 mt-2">Voice choices come from this browser and device. The selected voice is saved to your Nexora account.</p>
          {voiceOutputSupported && voices.length === 0 && <p className="text-[11px] text-base-50/35 mt-1">Waiting for this browser to load its available voices.</p>}
        </div>
        {(!voiceInputSupported || !voiceOutputSupported) && (
          <p className="text-[11px] text-base-50/30 mt-2">
            Some voice features aren't supported in this browser. Try Chrome or Edge for full support.
          </p>
        )}
      </Section>

      <Section title="Data">
        {hasLegacyData && <Row label="Import data from this browser">
          <button type="button" onClick={onImportLegacyData} className="text-xs px-3 py-1.5 rounded-lg bg-ember/15 text-ember hover:bg-ember/25 transition-colors">Review & import</button>
        </Row>}
        <Row label="Clear all memories">
          <button
            onClick={() => confirm("Delete all memories? This can't be undone.") && onClearMemories()}
            className="text-xs px-3 py-1.5 rounded-lg bg-red-500/10 text-red-400 hover:bg-red-500/20 transition-colors"
          >
            Clear
          </button>
        </Row>
        <Row label="Delete all chat history">
          <button
            onClick={() =>
              confirm("Delete all conversations? This can't be undone.") && onClearHistory()
            }
            className="text-xs px-3 py-1.5 rounded-lg bg-red-500/10 text-red-400 hover:bg-red-500/20 transition-colors"
          >
            Delete all
          </button>
        </Row>
      </Section>
      <img src="/logo-full.png" alt="Nexora Studio" className="w-44 mx-auto mt-8 mb-4 opacity-90" />
    </div>
  );
}
