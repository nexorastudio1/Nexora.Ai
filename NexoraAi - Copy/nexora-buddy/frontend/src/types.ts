export type Role = "user" | "assistant";

export interface ChatMessage {
  id: string;
  role: Role;
  content: string;
  createdAt: number;
  attachments?: AttachmentInfo[];
}

export interface AttachmentInfo {
  name: string;
  mimeType: string;
  size: number;
  uploadId?: string;
}

export type BuddyMode = "friendly" | "coding" | "study" | "creative";

export interface Conversation {
  id: string;
  title: string;
  mode: BuddyMode;
  messages: ChatMessage[];
  createdAt: number;
  updatedAt: number;
}

export interface MemoryEntry {
  id: string;
  label: string;
  value: string;
  createdAt: number;
}

export type FontSize = "sm" | "md" | "lg";
export type ThemeMode = "dark" | "light" | "system";

export interface PasscodeState {
  enabled: boolean;
  hash: string | null;
}

export interface Settings {
  theme: ThemeMode;
  fontSize: FontSize;
  personality: string;
  voiceInputEnabled: boolean;
  voiceOutputEnabled: boolean;
  voiceRate: number;
  voiceURI: string;
  displayName: string;
  accentColor: string;
  passcode: PasscodeState;
}
