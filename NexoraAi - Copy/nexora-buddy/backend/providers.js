import { buildSystemPrompt } from "./systemPrompt.js";

const DEFAULTS = {
  gemini: { key: "GEMINI_API_KEY", modelKey: "GEMINI_MODEL", model: "gemini-4-hydrogen" },
  openai: { key: "OPENAI_API_KEY", modelKey: "OPENAI_MODEL", model: "gpt-6.2-sol" },
  groq: { key: "GROQ_API_KEY", modelKey: "GROQ_MODEL", model: "qwen/qwen3.8-27b" },
};

export class ProviderError extends Error {
  constructor(provider, status, message, { retryable = false, cause } = {}) {
    super(message, { cause });
    this.name = "ProviderError";
    this.provider = provider;
    this.status = status;
    this.retryable = retryable;
  }
}

export function getConfiguredProviders(env = process.env) {
  const order = (env.AI_PROVIDER_ORDER || "gemini,openai,groq")
    .split(",").map((name) => name.trim().toLowerCase()).filter((name) => name in DEFAULTS);
  const uniqueOrder = [...new Set(order)];
  for (const name of Object.keys(DEFAULTS)) if (!uniqueOrder.includes(name)) uniqueOrder.push(name);

  return uniqueOrder.flatMap((name) => {
    const defaults = DEFAULTS[name];
    const key = env[defaults.key]?.trim();
    if (!key || key === "your-gemini-api-key-here" || key === "your-openai-api-key-here" || key === "your-groq-api-key-here") return [];
    return [{
      name,
      key,
      model: env[defaults.modelKey]?.trim() || defaults.model,
    }];
  });
}

export function createProviderSelector(providers, { cooldownMs = 30_000 } = {}) {
  const preference = new Map(providers.map((provider, index) => [provider.name, index]));
  const health = new Map();

  return {
    order() {
      const now = Date.now();
      return [...providers].sort((a, b) => {
        const aState = health.get(a.name);
        const bState = health.get(b.name);
        const aCooling = Boolean(aState?.cooldownUntil > now);
        const bCooling = Boolean(bState?.cooldownUntil > now);
        if (aCooling !== bCooling) return aCooling ? 1 : -1;
        if (Number.isFinite(aState?.firstTokenMs) && Number.isFinite(bState?.firstTokenMs)) {
          return aState.firstTokenMs - bState.firstTokenMs;
        }
        return preference.get(a.name) - preference.get(b.name);
      });
    },
    success(name, firstTokenMs) {
      const prior = health.get(name) || {};
      const sample = Number.isFinite(firstTokenMs) ? Math.max(0, firstTokenMs) : prior.firstTokenMs;
      health.set(name, {
        firstTokenMs: Number.isFinite(prior.firstTokenMs) && Number.isFinite(sample)
          ? Math.round(prior.firstTokenMs * 0.7 + sample * 0.3)
          : sample,
        cooldownUntil: 0,
      });
    },
    failure(name, error) {
      const duration = error?.status === 401 || error?.status === 403
        ? Math.max(cooldownMs, 5 * 60_000)
        : error?.status === 429
          ? Math.max(cooldownMs, 60_000)
          : cooldownMs;
      health.set(name, { ...health.get(name), cooldownUntil: Date.now() + duration });
    },
  };
}

function getAttachmentData(attachment, uploadStore, userId) {
  if (attachment.uploadId) {
    const stored = uploadStore?.get(attachment.uploadId, userId);
    if (!stored) return { expired: true };
    return { ...stored, uploaded: true };
  }
  if (attachment.data) {
    return {
      name: attachment.name,
      mimeType: attachment.mimeType,
      size: Math.floor(attachment.data.length * 3 / 4),
      buffer: Buffer.from(attachment.data, "base64"),
    };
  }
  if (attachment.text) return { name: attachment.name, mimeType: attachment.mimeType, text: attachment.text, size: attachment.size || 0 };
  return { expired: true };
}

export function resolveMessages(messages, uploadStore, userId) {
  return messages.map((message, messageIndex) => ({
    ...message,
    attachments: message.attachments.map((attachment) => {
      const resolved = getAttachmentData(attachment, uploadStore, userId);
      if (resolved.expired && messageIndex === messages.length - 1 && message.role === "user") {
        throw new ProviderError("upload", 410, `The temporary upload for ${attachment.name} expired. Attach it again and retry.`);
      }
      return { ...attachment, ...resolved };
    }),
  }));
}

function getTextContent(value) {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map((part) => part?.text || "").join("");
  return "";
}

function getSseData(event) {
  return event.split(/\r?\n/)
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart())
    .join("\n");
}

export async function* readProviderDeltas(body, providerName) {
  if (!body) throw new ProviderError(providerName, 502, "The AI provider returned no response stream.");
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const events = buffer.split(/\r?\n\r?\n/);
      buffer = events.pop() || "";
      for (const event of events) {
        const data = getSseData(event);
        if (!data || data === "[DONE]") continue;
        yield parseDelta(data, providerName);
      }
    }
    buffer += decoder.decode();
    if (buffer.trim()) {
      const data = getSseData(buffer);
      if (data && data !== "[DONE]") yield parseDelta(data, providerName);
    }
  } finally {
    reader.releaseLock();
  }
}

function parseDelta(data, providerName) {
  let parsed;
  try {
    parsed = JSON.parse(data);
  } catch {
    throw new ProviderError(providerName, 502, "The AI provider returned an invalid streaming response.");
  }
  if (parsed?.error) {
    throw new ProviderError(providerName, 502, parsed.error.message || "The AI provider returned a streaming error.");
  }

  if (providerName === "gemini" && parsed?.event_type === "error") {
    throw new ProviderError(providerName, 502, parsed.error?.message || "Gemini could not complete this interaction.");
  }
  if (providerName === "gemini" && parsed?.event_type === "step.delta") {
    return parsed.delta?.type === "text" ? parsed.delta.text || "" : "";
  }
  if (providerName === "gemini") {
    return (parsed?.candidates?.[0]?.content?.parts || []).map((part) => part.text || "").join("");
  }
  const content = parsed?.choices?.[0]?.delta?.content;
  return getTextContent(content);
}

function makeTextParts(attachment) {
  if (attachment.expired) return `\n\n[Earlier attachment ${attachment.name} expired from temporary storage. Ask the user to attach it again.]`;
  if (attachment.text) return `\n\nAttached file: ${attachment.name}\n${attachment.text}`;
  if (attachment.buffer && attachment.mimeType.startsWith("text/")) return `\n\nAttached file: ${attachment.name}\n${attachment.buffer.toString("utf8")}`;
  return "";
}

async function uploadToGemini(attachment, provider, fetchImpl, signal, env) {
  if (attachment.geminiUri) return attachment.geminiUri;
  const base = new URL(env.GEMINI_API_BASE_URL || "https://generativelanguage.googleapis.com/v1beta");
  const uploadUrl = new URL("/upload/v1beta/files", base.origin);
  const start = await fetchImpl(uploadUrl, {
    method: "POST",
    signal,
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": provider.key,
      "X-Goog-Upload-Protocol": "resumable",
      "X-Goog-Upload-Command": "start",
      "X-Goog-Upload-Header-Content-Length": String(attachment.buffer.length),
      "X-Goog-Upload-Header-Content-Type": attachment.mimeType,
    },
    body: JSON.stringify({ file: { displayName: attachment.name } }),
  });
  if (!start.ok) throw await makeProviderError(provider.name, start);
  const resumableUrl = start.headers.get("x-goog-upload-url");
  if (!resumableUrl) throw new ProviderError(provider.name, 502, "Gemini did not return a resumable upload URL.");

  const completed = await fetchImpl(resumableUrl, {
    method: "POST",
    signal,
    headers: {
      "Content-Length": String(attachment.buffer.length),
      "X-Goog-Upload-Offset": "0",
      "X-Goog-Upload-Command": "upload, finalize",
    },
    body: attachment.buffer,
  });
  if (!completed.ok) throw await makeProviderError(provider.name, completed);
  const result = await completed.json().catch(() => null);
  const uri = result?.file?.uri || result?.uri;
  if (!uri) throw new ProviderError(provider.name, 502, "Gemini finished uploading the file but returned no file URI.");
  attachment.geminiUri = uri;
  return uri;
}

async function makeProviderError(providerName, response) {
  const text = await response.text().catch(() => "");
  let detail = "";
  try { detail = JSON.parse(text)?.error?.message || ""; } catch { /* provider error bodies are not always JSON */ }
  const message = detail.toLowerCase();
  let userMessage;
  if (response.status === 401 || response.status === 403) {
    userMessage = `${providerName} rejected its API key or model access. Check that provider's key and model permissions.`;
  } else if (response.status === 429) {
    userMessage = `${providerName} is rate-limited or out of quota.`;
  } else if (response.status === 400 && /model|not found|unsupported/.test(message)) {
    userMessage = `${providerName} rejected the configured model. Check the model name in the backend environment.`;
  } else if (response.status === 413) {
    userMessage = `${providerName} rejected the request size. Try a smaller image or a provider with larger file support.`;
  } else {
    userMessage = `${providerName} request failed (HTTP ${response.status}).`;
  }
  return new ProviderError(providerName, response.status, userMessage, {
    retryable: response.status === 408 || response.status === 429 || response.status >= 500,
  });
}

async function prepareGeminiInteractionInput(messages, provider, fetchImpl, signal, env) {
  const steps = [];
  for (const message of messages) {
    const content = [];
    if (message.content) content.push({ type: "text", text: message.content });
    for (const attachment of message.attachments) {
      if (attachment.expired) {
        content.push({ type: "text", text: makeTextParts(attachment) });
      } else if (attachment.buffer && attachment.mimeType.startsWith("image/")) {
        if (attachment.buffer.length > 12 * 1024 * 1024) {
          const uri = await uploadToGemini(attachment, provider, fetchImpl, signal, env);
          content.push({ type: "image", uri, mime_type: attachment.mimeType });
        } else {
          content.push({ type: "image", data: attachment.buffer.toString("base64"), mime_type: attachment.mimeType });
        }
      } else if (attachment.buffer && attachment.mimeType === "application/pdf") {
        const uri = await uploadToGemini(attachment, provider, fetchImpl, signal, env);
        content.push({ type: "document", uri, mime_type: attachment.mimeType });
      } else {
        const text = makeTextParts(attachment);
        if (text) content.push({ type: "text", text });
      }
    }
    if (!content.length) content.push({ type: "text", text: " " });
    steps.push({ type: message.role === "assistant" ? "model_output" : "user_input", content });
  }
  return steps;
}

async function geminiInteractionRequest(provider, input, { fetchImpl, signal, env, stream }) {
  const apiInput = await prepareGeminiInteractionInput(input.messages, provider, fetchImpl, signal, env);
  const systemPrompt = input.requiresWebSearch
    ? `${buildSystemPrompt(input.mode, input.memories, input.userName, input.personality)}\n\nFor this answer, use Google Search to verify the current information. Be clear about what the current web results establish and do not present unsupported current claims as verified.`
    : buildSystemPrompt(input.mode, input.memories, input.userName, input.personality);
  const base = (env.GEMINI_API_BASE_URL || "https://generativelanguage.googleapis.com/v1beta").replace(/\/+$/, "");
  return {
    url: `${base}/interactions`,
    headers: { "Content-Type": "application/json", "x-goog-api-key": provider.key, "Api-Revision": "2026-05-20" },
    body: JSON.stringify({
      model: provider.model,
      input: apiInput,
      system_instruction: systemPrompt,
      stream,
      store: false,
      generation_config: { max_output_tokens: 2048 },
      ...(input.requiresWebSearch ? { tools: [{ type: "google_search" }] } : {}),
    }),
  };
}

export async function openGroundedCompletion(provider, input, { fetchImpl = globalThis.fetch, signal, env = process.env } = {}) {
  const request = await geminiInteractionRequest(provider, input, { fetchImpl, signal, env, stream: false });
  let response;
  try {
    response = await fetchImpl(request.url, { method: "POST", headers: request.headers, body: request.body, signal });
  } catch (error) {
    if (error?.name === "AbortError" || error?.name === "TimeoutError") throw new ProviderError(provider.name, 408, "Gemini Search timed out.", { retryable: true, cause: error });
    throw new ProviderError(provider.name, 503, "Gemini Search is unreachable. Check the backend network connection.", { retryable: true, cause: error });
  }
  if (!response.ok) throw await makeProviderError(provider.name, response);
  const result = await response.json().catch(() => null);
  const steps = result?.steps || result?.interaction?.steps || [];
  const textBlocks = steps.filter((step) => step.type === "model_output").flatMap((step) => step.content || []).filter((part) => part.type === "text");
  const text = textBlocks.map((part) => part.text || "").join("\n").trim();
  if (!text) throw new ProviderError(provider.name, 502, "Gemini Search returned an empty answer.");
  const seen = new Set();
  const sources = textBlocks.flatMap((part) => part.annotations || [])
    .filter((annotation) => annotation.type === "url_citation" && typeof annotation.url === "string")
    .flatMap((annotation) => {
      try {
        const url = new URL(annotation.url);
        if (url.protocol !== "https:" && url.protocol !== "http:") return [];
        if (seen.has(url.href)) return [];
        seen.add(url.href);
        return [{ title: String(annotation.title || url.hostname).slice(0, 120), url: url.href }];
      } catch { return []; }
    }).slice(0, 8);
  return { text, sources };
}

function buildOpenAIStyleMessages(messages, systemPrompt, providerName) {
  const output = [{ role: "system", content: systemPrompt }];
  for (const message of messages) {
    const content = [];
    if (message.content) content.push({ type: "text", text: message.content });
    for (const attachment of message.attachments) {
      if (attachment.expired) {
        content.push({ type: "text", text: makeTextParts(attachment) });
        continue;
      }
      if (attachment.mimeType === "application/pdf") {
        throw new ProviderError(providerName, 400, `${providerName} does not support PDF attachments in chat. Configure Gemini for PDF analysis.`);
      }
      if (attachment.buffer && attachment.mimeType.startsWith("image/")) {
        if (providerName === "groq" && attachment.buffer.length > 15 * 1024 * 1024) {
          throw new ProviderError(providerName, 413, "Groq's vision API accepts image data up to 20 MB after encoding. This image is too large for the Groq fallback.");
        }
        content.push({
          type: "image_url",
          image_url: { url: `data:${attachment.mimeType};base64,${attachment.buffer.toString("base64")}` },
        });
      } else if (attachment.data && attachment.mimeType.startsWith("image/")) {
        content.push({ type: "image_url", image_url: { url: `data:${attachment.mimeType};base64,${attachment.data}` } });
      } else {
        const text = makeTextParts(attachment);
        if (text) content.push({ type: "text", text });
      }
    }
    output.push({ role: message.role === "assistant" ? "assistant" : "user", content: content.length === 1 && content[0].type === "text" ? content[0].text : content });
  }
  return output;
}

export async function openProviderStream(provider, input, {
  env = process.env,
  fetchImpl = globalThis.fetch,
  uploadStore,
  signal,
} = {}) {
  const systemPrompt = buildSystemPrompt(input.mode, input.memories, input.userName, input.personality);
  let url;
  let headers;
  let body;

  if (provider.name === "gemini") {
    const interaction = await geminiInteractionRequest(provider, input, { fetchImpl, signal, env, stream: true });
    url = interaction.url;
    headers = interaction.headers;
    body = interaction.body;
  } else {
    const base = (provider.name === "openai"
      ? env.OPENAI_BASE_URL || "https://api.openai.com/v1"
      : env.GROQ_BASE_URL || "https://api.groq.com/openai/v1").replace(/\/$/, "");
    url = `${base}/chat/completions`;
    headers = { "Content-Type": "application/json", Authorization: `Bearer ${provider.key}` };
    body = JSON.stringify({
      model: provider.model,
      messages: buildOpenAIStyleMessages(input.messages, systemPrompt, provider.name),
      max_completion_tokens: 2048,
      stream: true,
    });
  }

  let response;
  try {
    response = await fetchImpl(url, { method: "POST", headers, body, signal });
  } catch (error) {
    if (error?.name === "AbortError" || error?.name === "TimeoutError") {
      throw new ProviderError(provider.name, 408, `${provider.name} timed out.`, { retryable: true, cause: error });
    }
    throw new ProviderError(provider.name, 503, `${provider.name} is unreachable. Check the backend network connection.`, { retryable: true, cause: error });
  }

  if (!response.ok) throw await makeProviderError(provider.name, response);
  return { response, deltas: readProviderDeltas(response.body, provider.name) };
}

export function publicProviderList(providers) {
  return providers.map(({ name, model }) => ({ provider: name, model }));
}
