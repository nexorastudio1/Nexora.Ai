import { useState } from "react";
import { Markdown } from "./Markdown";
import { CheckIcon, CopyIcon, FileIcon, ImageIcon, SpeakerIcon } from "./Icons";
import type { ChatMessage } from "../types";
import { formatFileSize } from "../utils/uploads";

interface Props {
  message: ChatMessage;
  onSpeak?: (text: string) => void;
  canSpeak?: boolean;
}

export function MessageBubble({ message, onSpeak, canSpeak }: Props) {
  const [copied, setCopied] = useState(false);
  const isUser = message.role === "user";

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(message.content);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      // Clipboard API unavailable - silently ignore
    }
  };

  if (isUser) {
    return (
      <div className="flex justify-end animate-fade-in-up">
        <div className="max-w-[90%] sm:max-w-[78%] rounded-3xl rounded-br-lg user-message px-4 py-3 sm:px-5 whitespace-pre-wrap break-words leading-relaxed">
          {message.content}
          {message.attachments?.length ? (
            <div className="mt-3 flex flex-wrap gap-2">
              {message.attachments.map((file, i) => (
                <div key={`${file.name}-${i}`} className="flex max-w-full items-center gap-2 rounded-xl border border-white/15 bg-black/10 px-2.5 py-2 text-left">
                  <span className="shrink-0 opacity-80">{file.mimeType.startsWith("image/") ? <ImageIcon width={15} height={15} /> : <FileIcon width={15} height={15} />}</span>
                  <span className="min-w-0"><span className="block max-w-40 truncate text-xs font-medium">{file.name}</span><span className="text-[10px] opacity-65">{formatFileSize(file.size)}</span></span>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      </div>
    );
  }

  return (
    <div className="flex justify-start gap-3 animate-fade-in-up group">
      <img src="/logo-mark.png" alt="" className="w-6 h-6 mt-1 object-contain shrink-0" />
      <div className="min-w-0 flex-1">
        <Markdown text={message.content} />
        <div className="flex items-center gap-1 mt-1 -ml-2 text-base-50/40">
          <button
            onClick={handleCopy}
            title="Copy"
            className="p-2 rounded-lg hover:bg-white/5 hover:text-base-50 transition-colors"
          >
            {copied ? <CheckIcon width={16} height={16} /> : <CopyIcon width={16} height={16} />}
          </button>
          {canSpeak && onSpeak && (
            <button
              onClick={() => onSpeak(message.content)}
              title="Read aloud"
              className="p-2 rounded-lg hover:bg-white/5 hover:text-base-50 transition-colors"
            >
              <SpeakerIcon width={16} height={16} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
