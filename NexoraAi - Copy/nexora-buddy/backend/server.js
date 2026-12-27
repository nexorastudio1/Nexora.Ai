import "dotenv/config";
import express from "express";
import cors from "cors";
import { fileURLToPath } from "node:url";
import { resolve } from "node:path";
import { validateBody } from "./validate.js";
import { createRateLimiter } from "./rateLimit.js";
import { createProviderSelector, getConfiguredProviders, openProviderStream, openGroundedCompletion, publicProviderList, ProviderError, resolveMessages } from "./providers.js";
import { ALLOWED_UPLOAD_TYPES, createUploadStore, MAX_UPLOAD_FILE_BYTES, MAX_UPLOAD_TOTAL_BYTES } from "./uploadStore.js";
import { runPythonInDocker, validatePythonFiles } from "./codeExecution.js";

const REQUEST_TIMEOUT_MS = 120_000;

function allowedOrigins(env) {
  const configured = (env.ALLOWED_ORIGIN || "http://localhost:5173")
    .split(",").map((origin) => origin.trim()).filter(Boolean);
  if (configured.includes("http://localhost:5173")) configured.push("http://127.0.0.1:5173");
  if (configured.includes("http://127.0.0.1:5173")) configured.push("http://localhost:5173");
  return [...new Set(configured)];
}

function cleanUploadName(value) {
  let name = "";
  try { name = decodeURIComponent(value || ""); } catch { name = ""; }
  return name.replace(/[\\/\u0000-\u001f\u007f]/g, "_").trim().slice(0, 180);
}

function createSupabaseAuthResolver(env, fetchImpl) {
  return async (req) => {
    const baseUrl = env.SUPABASE_URL?.trim().replace(/\/+$/, "");
    const publicKey = (env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || "").trim();
    if (!baseUrl || !publicKey) {
      const error = new Error("Authentication is not configured on the backend. Set SUPABASE_URL and SUPABASE_PUBLISHABLE_KEY.");
      error.status = 503;
      throw error;
    }
    const authorization = req.get("Authorization") || "";
    const token = authorization.match(/^Bearer\s+(\S+)$/i)?.[1];
    if (!token) {
      const error = new Error("Sign in to Nexora before using this API.");
      error.status = 401;
      throw error;
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8_000);
    try {
      const response = await fetchImpl(`${baseUrl}/auth/v1/user`, {
        headers: { apikey: publicKey, Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
      if (response.status === 401 || response.status === 403) {
        const error = new Error("Your sign-in session is invalid or expired. Sign in again.");
        error.status = 401;
        throw error;
      }
      if (!response.ok) {
        const error = new Error("The authentication service could not validate your session.");
        error.status = 503;
        throw error;
      }
      const user = await response.json();
      if (!user?.id) {
        const error = new Error("The authentication service returned an invalid session.");
        error.status = 401;
        throw error;
      }
      return user;
    } catch (error) {
      if (error?.status) throw error;
      const unavailable = new Error(controller.signal.aborted
        ? "The authentication service timed out. Try again."
        : "The authentication service is unreachable. Check the backend connection.");
      unavailable.status = 503;
      throw unavailable;
    } finally {
      clearTimeout(timeout);
    }
  };
}

function getSupabasePublicKey(env) {
  return (env.SUPABASE_PUBLISHABLE_KEY || env.SUPABASE_ANON_KEY || "").trim();
}

function getBearerToken(req) {
  return (req.get("Authorization") || "").match(/^Bearer\s+(\S+)$/i)?.[1] || "";
}

async function supabaseRestRequest({ env, fetchImpl, token, path, method = "GET", body, prefer, timeoutMs = 8_000 }) {
  const baseUrl = env.SUPABASE_URL?.trim().replace(/\/+$/, "");
  const publicKey = getSupabasePublicKey(env);
  if (!baseUrl || !publicKey) {
    const error = new Error("Supabase is not configured on the backend.");
    error.status = 503;
    throw error;
  }
  if (!token) {
    const error = new Error("A verified account session is required.");
    error.status = 401;
    throw error;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${baseUrl}/rest/v1/${path}`, {
      method,
      headers: {
        apikey: publicKey,
        Authorization: `Bearer ${token}`,
        ...(body === undefined ? {} : { "Content-Type": "application/json" }),
        ...(prefer ? { Prefer: prefer } : {}),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: controller.signal,
    });
    if (!response.ok) {
      const payload = await response.json().catch(() => null);
      const error = new Error(payload?.message || payload?.details || "Supabase could not complete the request.");
      error.status = response.status >= 500 ? 503 : response.status;
      throw error;
    }
    if (method === "HEAD" || response.status === 204) return null;
    const responseText = await response.text();
    return responseText ? JSON.parse(responseText) : null;
  } catch (error) {
    if (error?.status) throw error;
    const unavailable = new Error(controller.signal.aborted
      ? "Supabase took too long to respond. Try again."
      : "Supabase could not be reached. Check the backend connection.");
    unavailable.status = 503;
    throw unavailable;
  } finally {
    clearTimeout(timeout);
  }
}

async function recordActivity(req, env, fetchImpl, activityType, details = {}) {
  if (!req.authUser?.id || !req.accessToken || !env.SUPABASE_URL || !getSupabasePublicKey(env)) return;
  try {
    await supabaseRestRequest({
      env,
      fetchImpl,
      token: req.accessToken,
      path: "user_activity",
      method: "POST",
      prefer: "return=minimal",
      body: { user_id: req.authUser.id, activity_type: activityType, details },
    });
  } catch {
    // Audit logging is best effort; it must not block chat or uploads.
  }
}

function lastUserQuery(messages) {
  const message = [...messages].reverse().find((entry) => entry.role === "user");
  return (message?.content || "").trim().slice(0, 1000);
}

function classifySearch(query) {
  if (/\b(news|breaking|election|current events)\b/i.test(query)) return "news";
  if (/\b(documentation|docs|changelog|release notes|api reference)\b/i.test(query)) return "docs";
  return "web";
}

function recordSuccessfulChat(req, env, fetchImpl, input) {
  void recordActivity(req, env, fetchImpl, input.requiresWebSearch ? "web_search" : "chat");
  if (!input.requiresWebSearch) return;
  const query = lastUserQuery(input.messages);
  if (!query) return;
  void supabaseRestRequest({
    env,
    fetchImpl,
    token: req.accessToken,
    path: "search_history",
    method: "POST",
    prefer: "return=minimal",
    body: { user_id: req.authUser.id, query, search_type: classifySearch(query) },
  }).catch(() => {
    // Search-history persistence should not fail an otherwise successful answer.
  });
}

function collectResolvedUploadBytes(messages) {
  const latestUser = [...messages].reverse().find((message) => message.role === "user");
  return latestUser?.attachments.reduce((sum, file) => sum + (file.buffer?.length || file.size || 0), 0) || 0;
}

export function requiresWebSearch(messages) {
  const recentUserText = messages.filter((message) => message.role === "user").slice(-3).map((message) => message.content).join(" ");
  return /\b(current(?:ly)?|latest|newest|today|tonight|right now|recent|this week|this month|this year|breaking|news|weather|stock price|market price|\bprice\b|pricing|release|released|version|documentation|docs|changelog|current events|president|prime minister|ceo|leader|availability|schedule|score|standings|election|search the web|look up online|\b20(?:2[5-9]|3\d)\b)\b/i.test(recentUserText);
}

function providerErrorResponse(errors) {
  if (!errors.length) {
    return { status: 503, error: "No AI provider is configured. Set GEMINI_API_KEY, OPENAI_API_KEY, or GROQ_API_KEY in the backend environment." };
  }
  const uploadError = errors.find((error) => error.status === 410);
  if (uploadError) return { status: 410, error: uploadError.message };
  const messages = [...new Set(errors.map((error) => error.message))];
  const allRateLimited = errors.every((error) => error.status === 429);
  const allAuthFailed = errors.every((error) => error.status === 401 || error.status === 403);
  const allTimedOut = errors.every((error) => error.status === 408);
  const status = allRateLimited ? 429 : allAuthFailed ? 503 : allTimedOut ? 504 : 502;
  const summary = allRateLimited
    ? `All configured AI providers are rate-limited or out of quota. ${messages.join(" ")}`
    : allAuthFailed
      ? `No configured AI provider accepted its API key. ${messages.join(" ")}`
      : allTimedOut
        ? `All configured AI providers timed out. ${messages.join(" ")}`
      : messages.join(" ");
  return { status, error: summary || "Every configured AI provider failed. Check backend configuration and try again." };
}

async function collectCompletion(input, providers, options) {
  if (!providers.length) throw new ProviderError("configuration", 503, providerErrorResponse([]).error);
  if (input.requiresWebSearch) {
    const provider = providers.find((candidate) => candidate.name === "gemini");
    if (!provider) throw new ProviderError("search", 503, "Live web search requires a configured Gemini API key. Add GEMINI_API_KEY and set a Gemini model with Google Search grounding enabled.");
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(new Error("Web search timed out")), options.timeoutMs);
    const requestStartedAt = performance.now();
    try {
      const result = await openGroundedCompletion(provider, input, { ...options, signal: controller.signal });
      options.selector?.success(provider.name, performance.now() - requestStartedAt);
      return { ...result, provider: provider.name, model: provider.model };
    } catch (error) {
      const normalized = error instanceof ProviderError ? error : controller.signal.aborted
        ? new ProviderError(provider.name, 408, "Gemini web search timed out.", { retryable: true, cause: error })
        : new ProviderError(provider.name, 502, "Gemini web search failed.", { cause: error });
      options.selector?.failure(provider.name, normalized);
      throw normalized;
    } finally {
      clearTimeout(timeout);
    }
  }
  const errors = [];
  for (let index = 0; index < providers.length; index += 1) {
    const provider = providers[index];
    const attempts = index === providers.length - 1 ? 2 : 1;
    for (let attempt = 0; attempt < attempts; attempt += 1) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(new Error("AI request timed out")), options.timeoutMs);
      const requestStartedAt = performance.now();
      let firstTokenAt = null;
      try {
        const stream = await openProviderStream(provider, input, { ...options, signal: controller.signal });
        let text = "";
        for await (const delta of stream.deltas) {
          if (delta && firstTokenAt === null) firstTokenAt = performance.now();
          text += delta;
        }
        if (!text.trim()) throw new ProviderError(provider.name, 502, `${provider.name} returned an empty answer.`);
        options.selector?.success(provider.name, firstTokenAt === null ? performance.now() - requestStartedAt : firstTokenAt - requestStartedAt);
        return { text, provider: provider.name, model: provider.model };
      } catch (error) {
        const normalized = error instanceof ProviderError
          ? error
          : new ProviderError(provider.name, 502, `${provider.name} could not complete the request.`, { cause: error });
        options.selector?.failure(provider.name, normalized);
        errors.push(normalized);
        if (!(normalized.retryable && attempt + 1 < attempts)) break;
      } finally {
        clearTimeout(timeout);
      }
    }
  }
  const response = providerErrorResponse(errors);
  const error = new ProviderError("providers", response.status, response.error);
  error.details = errors;
  throw error;
}

function setEventStreamHeaders(res) {
  res.status(200);
  res.setHeader("Content-Type", "text/event-stream; charset=utf-8");
  res.setHeader("Cache-Control", "no-cache, no-transform");
  res.setHeader("Connection", "keep-alive");
  res.setHeader("X-Accel-Buffering", "no");
  res.flushHeaders?.();
}

function writeEvent(res, payload) {
  res.write(`data: ${JSON.stringify(payload)}\n\n`);
}

export function createApp({ env = process.env, fetchImpl = globalThis.fetch, rateLimitMax, uploadStore = createUploadStore(), pythonRunner = runPythonInDocker, authResolver } = {}) {
  const app = express();
  app.disable("x-powered-by");
  if (env.TRUST_PROXY) app.set("trust proxy", Number(env.TRUST_PROXY) || 1);

  const limiter = createRateLimiter({ windowMs: 60_000, max: rateLimitMax || Number(env.RATE_LIMIT_PER_MIN) || 20 });
  const uploadLimiter = createRateLimiter({ windowMs: 60_000, max: Number(env.UPLOAD_RATE_LIMIT_PER_MIN) || 30 });
  const codeLimiter = createRateLimiter({ windowMs: 60_000, max: Number(env.CODE_EXECUTION_PER_MIN) || 10 });
  const activityLimiter = createRateLimiter({ windowMs: 60_000, max: 60 });
  const requestTimeoutMs = Math.max(1_000, Number(env.AI_REQUEST_TIMEOUT_MS) || REQUEST_TIMEOUT_MS);
  const providers = getConfiguredProviders(env);
  const providerSelector = createProviderSelector(providers);
  const injectedAuthResolver = typeof authResolver === "function";

  app.locals.uploadStore = uploadStore;
  app.use((req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "no-referrer");
    next();
  });
  app.use(cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins(env).includes(origin)) return callback(null, true);
      return callback(new Error("This origin is not allowed by the backend CORS policy."));
    },
  }));
  app.get("/api/health", (req, res) => {
    res.json({
      ok: true,
      hasApiKey: providers.length > 0,
      providers: publicProviderList(providers),
      maxUploadFileBytes: MAX_UPLOAD_FILE_BYTES,
      maxUploadTotalBytes: MAX_UPLOAD_TOTAL_BYTES,
    });
  });

  const resolveAuth = authResolver || createSupabaseAuthResolver(env, fetchImpl);
  app.use("/api", async (req, res, next) => {
    try {
      req.accessToken = getBearerToken(req);
      const user = await resolveAuth(req);
      if (!user.email_confirmed_at && !user.confirmed_at) {
        return res.status(403).json({ error: "Verify your email address before using Nexora." });
      }
      req.authUser = user;
      if (!injectedAuthResolver) {
        const query = new URLSearchParams({ select: "account_status", id: `eq.${user.id}`, limit: "1" });
        const profiles = await supabaseRestRequest({ env, fetchImpl, token: req.accessToken, path: `profiles?${query}` });
        if (!profiles?.length) return res.status(403).json({ error: "This account does not have an active Nexora profile." });
        if (profiles[0].account_status !== "active") return res.status(403).json({ error: "This Nexora account is suspended. Contact an administrator." });
      }
      return next();
    } catch (error) {
      return res.status(error.status || 503).json({ error: error.message || "Could not validate your account." });
    }
  });

  app.use(express.json({ limit: "13mb" }));

  async function requireAdmin(req, res, next) {
    try {
      const query = new URLSearchParams({
        select: "role",
        user_id: `eq.${req.authUser.id}`,
        role: "eq.admin",
        limit: "1",
      });
      const roles = await supabaseRestRequest({ env, fetchImpl, token: req.accessToken, path: `user_roles?${query}` });
      if (!roles?.some((entry) => entry.role === "admin")) {
        return res.status(403).json({ error: "Administrator access is required." });
      }
      req.isAdmin = true;
      return next();
    } catch (error) {
      const status = error.status === 401 || error.status === 403 ? error.status : 503;
      return res.status(status).json({ error: status === 403 ? "Administrator access is required." : error.message || "Administrator permissions could not be verified." });
    }
  }

  app.get("/api/search-history", async (req, res) => {
    const requestedLimit = Number.parseInt(String(req.query.limit || "50"), 10);
    const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(requestedLimit, 100)) : 50;
    const query = new URLSearchParams({
      select: "id,query,search_type,created_at",
      user_id: `eq.${req.authUser.id}`,
      order: "created_at.desc",
      limit: String(limit),
    });
    try {
      const rows = await supabaseRestRequest({ env, fetchImpl, token: req.accessToken, path: `search_history?${query}` });
      res.json({ items: rows || [] });
    } catch (error) {
      res.status(error.status || 503).json({ error: error.message || "Search history could not be loaded." });
    }
  });

  app.delete("/api/search-history/:id", async (req, res) => {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.id)) return res.status(400).json({ error: "Search-history reference is invalid." });
    const query = new URLSearchParams({ id: `eq.${req.params.id}`, user_id: `eq.${req.authUser.id}` });
    try {
      await supabaseRestRequest({ env, fetchImpl, token: req.accessToken, path: `search_history?${query}`, method: "DELETE", prefer: "return=minimal" });
      res.status(204).end();
    } catch (error) {
      res.status(error.status || 503).json({ error: error.message || "Search history could not be deleted." });
    }
  });

  app.post("/api/activity", activityLimiter, async (req, res) => {
    const allowedTypes = new Set(["logout", "password_updated", "profile_updated", "avatar_uploaded", "avatar_removed"]);
    const activityType = req.body?.type;
    if (!allowedTypes.has(activityType)) return res.status(400).json({ error: "That activity type is not allowed." });
    try {
      await supabaseRestRequest({
        env,
        fetchImpl,
        token: req.accessToken,
        path: "user_activity",
        method: "POST",
        prefer: "return=minimal",
        body: { user_id: req.authUser.id, activity_type: activityType },
      });
      res.status(202).json({ ok: true });
    } catch (error) {
      res.status(error.status || 503).json({ error: error.message || "The activity could not be recorded." });
    }
  });

  app.use("/api/admin", requireAdmin);
  app.get("/api/admin/me", (req, res) => {
    res.json({ id: req.authUser.id, email: req.authUser.email || null, role: "admin" });
  });
  app.get("/api/admin/stats", async (req, res) => {
    try {
      const stats = await supabaseRestRequest({
        env,
        fetchImpl,
        token: req.accessToken,
        path: "rpc/nexora_admin_stats",
        method: "POST",
        body: {},
      });
      res.json(stats || {});
    } catch (error) {
      res.status(error.status || 503).json({ error: error.message || "Account statistics could not be loaded." });
    }
  });
  app.get("/api/admin/accounts", async (req, res) => {
    const search = typeof req.query.q === "string" ? req.query.q.trim().slice(0, 120) : "";
    const requestedLimit = Number.parseInt(String(req.query.limit || "50"), 10);
    const requestedOffset = Number.parseInt(String(req.query.offset || "0"), 10);
    const limit = Number.isFinite(requestedLimit) ? Math.max(1, Math.min(requestedLimit, 100)) : 50;
    const offset = Number.isFinite(requestedOffset) ? Math.max(0, requestedOffset) : 0;
    try {
      const accounts = await supabaseRestRequest({
        env,
        fetchImpl,
        token: req.accessToken,
        path: "rpc/nexora_admin_search_accounts",
        method: "POST",
        body: { p_query: search, p_limit: limit, p_offset: offset },
      });
      res.json({ items: accounts || [] });
    } catch (error) {
      res.status(error.status || 503).json({ error: error.message || "Accounts could not be loaded." });
    }
  });
  app.get("/api/admin/accounts/:userId/search-history", async (req, res) => {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.userId)) return res.status(400).json({ error: "Account reference is invalid." });
    const query = new URLSearchParams({
      select: "id,user_id,query,search_type,created_at",
      user_id: `eq.${req.params.userId}`,
      order: "created_at.desc",
      limit: "100",
    });
    try {
      const rows = await supabaseRestRequest({ env, fetchImpl, token: req.accessToken, path: `search_history?${query}` });
      res.json({ items: rows || [] });
    } catch (error) {
      res.status(error.status || 503).json({ error: error.message || "Account search history could not be loaded." });
    }
  });
  app.get("/api/admin/accounts/:userId/activity", async (req, res) => {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.userId)) return res.status(400).json({ error: "Account reference is invalid." });
    const query = new URLSearchParams({
      select: "id,user_id,actor_user_id,activity_type,details,created_at",
      user_id: `eq.${req.params.userId}`,
      order: "created_at.desc",
      limit: "100",
    });
    try {
      const rows = await supabaseRestRequest({ env, fetchImpl, token: req.accessToken, path: `user_activity?${query}` });
      res.json({ items: rows || [] });
    } catch (error) {
      res.status(error.status || 503).json({ error: error.message || "Account activity could not be loaded." });
    }
  });
  app.patch("/api/admin/accounts/:userId/status", async (req, res) => {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.userId)) return res.status(400).json({ error: "Account reference is invalid." });
    const status = req.body?.status;
    if (status !== "active" && status !== "suspended") return res.status(400).json({ error: "Status must be active or suspended." });
    try {
      await supabaseRestRequest({
        env,
        fetchImpl,
        token: req.accessToken,
        path: "rpc/nexora_admin_set_account_status",
        method: "POST",
        body: { p_user_id: req.params.userId, p_status: status },
      });
      res.json({ ok: true, status });
    } catch (error) {
      const statusCode = error.status === 401 || error.status === 403 || error.status === 404 || error.status === 400 ? error.status : 503;
      res.status(statusCode).json({ error: error.message || "The account status could not be changed." });
    }
  });

  app.post("/api/uploads", uploadLimiter, express.raw({ type: "application/octet-stream", limit: `${MAX_UPLOAD_FILE_BYTES}` }), (req, res) => {
    if (!Buffer.isBuffer(req.body) || req.body.length === 0) return res.status(400).json({ error: "The upload was empty or was not sent as binary data." });
    if (req.body.length > MAX_UPLOAD_FILE_BYTES) return res.status(413).json({ error: `Each file can be up to ${Math.floor(MAX_UPLOAD_FILE_BYTES / 1024 / 1024)} MB.` });

    const name = cleanUploadName(req.get("X-File-Name"));
    const mimeType = (req.get("X-File-Type") || "").toLowerCase();
    if (!name || !ALLOWED_UPLOAD_TYPES.has(mimeType)) return res.status(415).json({ error: "Unsupported file type. Use a supported image, PDF, or text file." });
    try {
      const entry = uploadStore.add({ userId: req.authUser.id, name, mimeType, buffer: req.body });
      void recordActivity(req, env, fetchImpl, "upload", { mimeType: entry.mimeType, size: entry.size });
      res.status(201).json({ uploadId: entry.id, name: entry.name, mimeType: entry.mimeType, size: entry.size });
    } catch (error) {
      res.status(error.status || 500).json({ error: error.message || "Could not store that upload." });
    }
  });

  app.delete("/api/uploads/:uploadId", (req, res) => {
    if (!/^[0-9a-f-]{36}$/i.test(req.params.uploadId)) return res.status(400).json({ error: "File upload reference is invalid." });
    uploadStore.remove(req.params.uploadId, req.authUser.id);
    res.status(204).end();
  });

  async function parseChatRequest(req, res) {
    const validated = validateBody(req.body);
    if (validated.error) {
      res.status(400).json({ error: validated.error });
      return null;
    }
    if (!providers.length) {
      res.status(503).json({ error: providerErrorResponse([]).error });
      return null;
    }
    try {
      const messages = resolveMessages(validated.messages, uploadStore, req.authUser.id);
      if (collectResolvedUploadBytes(messages) > MAX_UPLOAD_TOTAL_BYTES) {
        res.status(413).json({ error: `Combined attachments must be no larger than ${Math.floor(MAX_UPLOAD_TOTAL_BYTES / 1024 / 1024)} MB.` });
        return null;
      }
      return { ...validated, messages, requiresWebSearch: requiresWebSearch(messages) };
    } catch (error) {
      res.status(error.status || 400).json({ error: error.message });
      return null;
    }
  }

  app.post("/api/chat", limiter, async (req, res) => {
    const input = await parseChatRequest(req, res);
    if (!input) return;
    try {
      const completion = await collectCompletion(input, providerSelector.order(), { env, fetchImpl, uploadStore, timeoutMs: requestTimeoutMs, selector: providerSelector });
      recordSuccessfulChat(req, env, fetchImpl, input);
      res.json({ text: completion.text, provider: completion.provider, model: completion.model, ...(completion.sources ? { sources: completion.sources, searched: true } : {}) });
    } catch (error) {
      if (error.details) for (const detail of error.details) console.warn(`AI provider ${detail.provider} failed (HTTP ${detail.status || "network"}).`);
      res.status(error.status || 502).json({ error: error.message || "All configured AI providers failed." });
    }
  });

  app.post("/api/chat/stream", limiter, async (req, res) => {
    const input = await parseChatRequest(req, res);
    if (!input) return;
    if (!providers.length) return res.status(503).json({ error: providerErrorResponse([]).error });

    const errors = [];
    const candidates = providerSelector.order();
    if (input.requiresWebSearch) {
      try {
        const completion = await collectCompletion(input, candidates, { env, fetchImpl, uploadStore, timeoutMs: requestTimeoutMs, selector: providerSelector });
        recordSuccessfulChat(req, env, fetchImpl, input);
        setEventStreamHeaders(res);
        const sources = completion.sources || [];
        const citationText = sources.length
          ? `\n\n**Web sources**\n\n${sources.map((source) => `- [${source.title.replace(/[\[\]]/g, "")}](${source.url})`).join("\n")}`
          : "\n\n**Web sources could not be verified for this answer. Treat current details as unconfirmed.**";
        writeEvent(res, { delta: `**Current web search**\n\n${completion.text}${citationText}` });
        writeEvent(res, { done: true, provider: completion.provider, model: completion.model });
        res.end();
        return;
      } catch (error) {
        const failure = error instanceof ProviderError ? error : new ProviderError("search", 502, "Live web search could not be completed.");
        res.status(failure.status || 502).json({ error: failure.message });
        return;
      }
    }
    for (let providerIndex = 0; providerIndex < candidates.length; providerIndex += 1) {
      const provider = candidates[providerIndex];
      const attempts = providerIndex === candidates.length - 1 ? 2 : 1;
      for (let attempt = 0; attempt < attempts; attempt += 1) {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(new Error("AI stream timed out")), requestTimeoutMs);
        const requestStartedAt = performance.now();
        let firstTokenAt = null;
        let clientDisconnected = false;
        const onClientClose = () => {
          if (!res.writableEnded) {
            clientDisconnected = true;
            controller.abort(new Error("Client disconnected"));
          }
        };
        res.once("close", onClientClose);
        try {
          const stream = await openProviderStream(provider, input, { env, fetchImpl, uploadStore, signal: controller.signal });
          let receivedText = false;
          for await (const delta of stream.deltas) {
            if (!delta) continue;
            if (firstTokenAt === null) firstTokenAt = performance.now();
            if (!res.headersSent) setEventStreamHeaders(res);
            receivedText = true;
            writeEvent(res, { delta });
          }
          if (!receivedText) throw new ProviderError(provider.name, 502, `${provider.name} returned an empty answer.`);
          providerSelector.success(provider.name, firstTokenAt - requestStartedAt);
          recordSuccessfulChat(req, env, fetchImpl, input);
          writeEvent(res, { done: true, provider: provider.name, model: provider.model });
          res.end();
          return;
        } catch (error) {
          if (clientDisconnected) return;
          const normalized = error instanceof ProviderError
            ? error
            : controller.signal.aborted
              ? new ProviderError(provider.name, 408, `${provider.name} timed out.`, { retryable: true, cause: error })
              : new ProviderError(provider.name, 502, `${provider.name} could not complete the request.`, { cause: error });
          providerSelector.failure(provider.name, normalized);
          errors.push(normalized);
          if (res.headersSent) {
            writeEvent(res, { error: "The response stream was interrupted. Your partial answer is shown; retry to continue." });
            writeEvent(res, { done: true });
            res.end();
            return;
          }
          if (!(normalized.retryable && attempt + 1 < attempts)) break;
        } finally {
          clearTimeout(timeout);
          res.off("close", onClientClose);
        }
      }
    }

    if (!res.headersSent) {
      const failure = providerErrorResponse(errors);
      for (const error of errors) console.warn(`AI provider ${error.provider} failed (HTTP ${error.status || "network"}).`);
      res.status(failure.status).json({ error: failure.error });
    }
  });

  app.post("/api/code/execute", codeLimiter, async (req, res) => {
    try {
      const source = validatePythonFiles({ code: req.body?.code, files: req.body?.files, mainFile: req.body?.mainFile });
      const result = await pythonRunner(source);
      return res.json(result);
    } catch (error) {
      return res.status(error.status || 500).json({
        error: error.status === 503 ? error.message : error.message || "Python code could not be run.",
      });
    }
  });

  app.use((error, req, res, next) => {
    if (res.headersSent) return next(error);
    if (error?.type === "entity.too.large") {
      const message = req.path === "/api/uploads"
        ? `Each file can be up to ${Math.floor(MAX_UPLOAD_FILE_BYTES / 1024 / 1024)} MB.`
        : "Request body is too large. Upload files through /api/uploads instead.";
      return res.status(413).json({ error: message });
    }
    if (error instanceof SyntaxError && "body" in error) return res.status(400).json({ error: "Request body must be valid JSON." });
    if (error.message?.includes("CORS")) return res.status(403).json({ error: "This website origin is not allowed by the backend." });
    console.error("Unhandled API error:", error.message);
    return res.status(500).json({ error: "The backend could not process that request." });
  });

  return app;
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1]);
if (isMain) {
  const app = createApp();
  const port = process.env.PORT || 3001;
  app.listen(port, () => {
    const providers = publicProviderList(getConfiguredProviders(process.env));
    console.log(`Nexora AI backend running on http://localhost:${port}; configured providers: ${providers.map((entry) => entry.provider).join(", ") || "none"}`);
  });
}
