import type { ReactNode } from "react";
import { EXAMPLE_PROMPTS } from "../constants";
import { BulbIcon, CodeIcon, GlobeIcon, SparkIcon } from "./Icons";

interface Props {
  onPick: (prompt: string) => void;
  userName?: string;
  children: ReactNode; // the chat input, centered under the greeting
}

const ICONS = [CodeIcon, GlobeIcon, BulbIcon, SparkIcon];

export function WelcomeScreen({ onPick, userName, children }: Props) {
  return (
    <div className="welcome-screen relative flex-1 flex flex-col items-center justify-center px-4 sm:px-6 py-8 sm:py-12 overflow-y-auto overflow-x-hidden animate-fade-in-up">
      {/* soft aurora glow behind the greeting, drawn from the logo colors */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-24 left-1/2 -translate-x-1/2 w-[620px] h-[420px] opacity-20 blur-3xl"
        style={{
          background:
            "radial-gradient(closest-side, var(--accent-from), transparent 70%), radial-gradient(closest-side at 70% 60%, var(--accent-to), transparent 70%)",
        }}
      />

      <div className="relative flex flex-col items-center w-full py-4">
        <div className="welcome-mark mb-6 flex h-[68px] w-[68px] items-center justify-center rounded-[22px] border border-white/10 bg-white/[0.045] p-3 shadow-card">
          <img src="/logo-mark.png" alt="Nexora AI" className="h-full w-full object-contain" />
        </div>
        <p className="eyebrow mb-3">YOUR AI WORKSPACE</p>
        <h1 className="max-w-3xl font-display text-3xl font-semibold tracking-tight text-base-50 text-center leading-tight sm:text-5xl">
          {userName ? `Welcome back, ${userName}` : "What can I help you with?"}
        </h1>
        <p className="max-w-lg text-base-50/55 mt-3 mb-7 text-center text-sm sm:text-base">Ask a question, explore an idea, or bring a file into the conversation.</p>

        {children}

        <div className="w-full max-w-[800px] mt-5 grid grid-cols-1 sm:grid-cols-2 gap-3">
          {EXAMPLE_PROMPTS.map((prompt, i) => {
            const Icon = ICONS[i % ICONS.length];
            return (
              <button
                key={prompt}
                onClick={() => onPick(prompt)}
                className="quick-prompt group flex items-center gap-3 px-4 py-3.5 rounded-2xl text-left text-sm text-base-50/75 border border-white/[0.075] hover:border-ember/35 hover:text-base-50 transition-all"
              >
                <span className="w-9 h-9 rounded-xl bg-white/[0.05] text-ember flex items-center justify-center shrink-0 group-hover:bg-ember/10 transition-colors">
                  <Icon width={16} height={16} />
                </span>
                {prompt}
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
