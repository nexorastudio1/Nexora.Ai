export const PLUGINS = [
  {
    id: "image-analysis",
    name: "Image understanding",
    category: "AI capability",
    description: "Attach photos and ask Nexora to describe, inspect, or reason about them.",
    details: "Sends selected images to the Gemini model through your Nexora backend.",
    icon: "image",
  },
  {
    id: "document-analysis",
    name: "Document analysis",
    category: "AI capability",
    description: "Read PDFs, text documents, and source files in a conversation for summaries and answers.",
    details: "Supports PDF, TXT, Markdown, CSV, JSON, and common code files.",
    icon: "file",
  },
  {
    id: "memory-context",
    name: "Saved memory",
    category: "Personalization",
    description: "Include your saved memory notes as context in new AI conversations.",
    details: "Your memory remains stored locally and can still be managed in Memory.",
    icon: "memory",
  },
] as const;

export type PluginId = (typeof PLUGINS)[number]["id"];
export type PluginState = Record<PluginId, boolean>;

export const DEFAULT_PLUGIN_STATE: PluginState = {
  "image-analysis": true,
  "document-analysis": true,
  "memory-context": true,
};
