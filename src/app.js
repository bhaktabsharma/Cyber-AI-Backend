import crypto from "node:crypto";
import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { buildMessages } from "./prompts.js";
import { DailyBudgetTracker } from "./limits.js";
import { redactSecrets } from "./redact.js";

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

const ALLOWED_APPS = new Set([
  "hashhunter",
  "bugbountyarsenal",
  "reconql",
  "casefile",
  "payloadsarsenal",
  "forensicsoc",
  "crawlspace",
  "obsydra",
]);

const ALLOWED_TASKS = new Set(["explain", "analyze", "report", "summarize", "learn"]);

function errorBody(code, message) {
  return {
    error: message,
    errorDetail: { code, message },
  };
}

export function createApp({
  fetchImpl = globalThis.fetch,
  budgetTracker = new DailyBudgetTracker(),
  rateLimitMax = Number(process.env.RATE_LIMIT_PER_MIN || 8),
} = {}) {
  const app = express();

  const allowedOrigins = (process.env.ALLOWED_ORIGINS ||
    "https://bhaktabsharma.github.io,http://localhost:5500,http://127.0.0.1:5500,http://localhost:5173,http://127.0.0.1:5173")
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);

  app.set("trust proxy", 1);
  app.use(helmet());
  app.use((req, res, next) => {
    const reqId = req.headers["x-request-id"] || crypto.randomUUID();
    req.requestId = String(reqId).slice(0, 64);
    res.setHeader("X-Request-ID", req.requestId);
    next();
  });

  app.use(cors({
    origin(origin, callback) {
      if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
      return callback(new Error("Origin not allowed by CORS."));
    },
    methods: ["GET", "POST", "OPTIONS"],
    allowedHeaders: ["Content-Type", "X-App-Key", "X-Request-ID"],
  }));
  app.use(express.json({ limit: "16kb" }));

  const aiLimiter = rateLimit({
    windowMs: 60 * 1000,
    limit: rateLimitMax,
    standardHeaders: "draft-7",
    legacyHeaders: false,
    message: errorBody("RATE_LIMITED", "Rate limit reached. Please wait a minute and try again."),
  });

  app.get("/", (_req, res) => {
    res.json({
      name: "Cyber AI Backend",
      status: "online",
      endpoints: ["/health", "/ready", "/api/ai"],
    });
  });

  app.get("/health", (_req, res) => {
    res.status(200).json({ status: "ok" });
  });

  app.get("/ready", (_req, res) => {
    const configured = Boolean(process.env.OPENROUTER_API_KEY);
    if (!configured) {
      return res.status(503).json({
        ready: false,
        ...errorBody("NOT_CONFIGURED", "AI service is not configured."),
      });
    }
    return res.status(200).json({ ready: true });
  });

  app.post("/api/ai", aiLimiter, async (req, res) => {
    try {
      if (!process.env.OPENROUTER_API_KEY) {
        return res.status(503).json(errorBody("NOT_CONFIGURED", "AI service is not configured."));
      }

      if (!req.body || typeof req.body !== "object" || Array.isArray(req.body)) {
        return res.status(400).json(errorBody("INVALID_BODY", "JSON object body is required."));
      }

      const { app: appName, task, input } = req.body;

      if (typeof appName !== "string" || !ALLOWED_APPS.has(appName)) {
        return res.status(400).json(errorBody("INVALID_APP", "Invalid app name."));
      }

      if (typeof task !== "string" || !ALLOWED_TASKS.has(task)) {
        return res.status(400).json(errorBody("INVALID_TASK", "Invalid task."));
      }

      if (input === undefined || input === null || (typeof input !== "string" && typeof input !== "object")) {
        return res.status(400).json(errorBody("INVALID_INPUT", "Input must be a non-empty string or object."));
      }

      const rawText = typeof input === "string" ? input : JSON.stringify(input);
      if (!rawText.trim()) {
        return res.status(400).json(errorBody("EMPTY_INPUT", "Input is required."));
      }
      if (rawText.length > 10000) {
        return res.status(413).json(errorBody("INPUT_TOO_LARGE", "Input is too large. Maximum is 10,000 characters."));
      }

      const clientKey = req.ip || "unknown";
      const budget = budgetTracker.checkAndConsume(clientKey);
      if (!budget.allowed) {
        res.setHeader("Retry-After", String(budget.retryAfter));
        return res.status(429).json(errorBody(budget.reason, "Daily AI budget exceeded. Please try again tomorrow."));
      }

      const sanitizedInput = redactSecrets(rawText);
      const messages = buildMessages({ app: appName, task, input: sanitizedInput });
      const primaryModel = process.env.OPENROUTER_MODEL || "google/gemma-4-26b-a4b-it:free";
      const fallbackEnabled = process.env.FALLBACK_ENABLED !== "false";
      const fallbackModel = process.env.OPENROUTER_FALLBACK_MODEL || "openrouter/free";
      const maxTokens = Math.min(Math.max(Number(process.env.MAX_OUTPUT_TOKENS || 1800), 200), 4000);
      const totalDeadlineMs = Math.min(Math.max(Number(process.env.REQUEST_TIMEOUT_MS || 60000), 1000), 120000);
      const deadlineAt = Date.now() + totalDeadlineMs;

      async function requestOpenRouter(targetModel) {
        const remainingMs = deadlineAt - Date.now();
        if (remainingMs <= 0) {
          const err = new Error("Request deadline exceeded");
          err.name = "TimeoutError";
          throw err;
        }
        const upstream = await fetchImpl(OPENROUTER_URL, {
          method: "POST",
          headers: {
            "Authorization": `Bearer ${process.env.OPENROUTER_API_KEY}`,
            "Content-Type": "application/json",
            "X-Title": "Cyber Intelligence AI Core",
          },
          body: JSON.stringify({
            model: targetModel,
            messages,
            max_tokens: maxTokens,
            temperature: 0.3,
          }),
          signal: AbortSignal.timeout(remainingMs),
        });
        const data = await upstream.json().catch(() => ({}));
        return { upstream, data };
      }

      let usedModel = primaryModel;
      let { upstream, data } = await requestOpenRouter(primaryModel);

      if (
        fallbackEnabled &&
        primaryModel !== fallbackModel &&
        (!upstream.ok || !data?.choices?.[0]?.message?.content?.trim())
      ) {
        const fb = await requestOpenRouter(fallbackModel);
        if (fb.upstream.ok && fb.data?.choices?.[0]?.message?.content?.trim()) {
          upstream = fb.upstream;
          data = fb.data;
          usedModel = data.model || fallbackModel;
        }
      }

      if (!upstream.ok) {
        const is429 = upstream.status === 429;
        return res.status(is429 ? 429 : 502).json(
          errorBody(
            is429 ? "UPSTREAM_RATE_LIMIT" : "UPSTREAM_ERROR",
            is429 ? "AI provider rate limit reached. Please retry shortly." : "AI provider request failed."
          )
        );
      }

      const content = data?.choices?.[0]?.message?.content?.trim();
      if (!content) {
        return res.status(502).json(errorBody("UPSTREAM_EMPTY", "AI provider returned an empty response."));
      }

      if (data?.usage?.total_tokens) {
        budgetTracker.recordTokens(data.usage.total_tokens);
      }

      return res.json({
        success: true,
        app: appName,
        task,
        model: data.model || usedModel,
        output: content,
        usage: data.usage || null,
      });
    } catch (error) {
      const isTimeout = error?.name === "TimeoutError" || error?.name === "AbortError";
      console.error(`[${req.requestId}] AI request error:`, isTimeout ? "Provider timeout" : error.message);
      return res.status(isTimeout ? 504 : 500).json(
        errorBody(
          isTimeout ? "UPSTREAM_TIMEOUT" : "INTERNAL_ERROR",
          isTimeout ? "AI provider timed out. Please try again." : "Internal server error."
        )
      );
    }
  });

  app.use((error, req, res, _next) => {
    if (error?.type === "entity.too.large") {
      return res.status(413).json(errorBody("BODY_TOO_LARGE", "Request body is too large."));
    }
    if (error?.message === "Origin not allowed by CORS.") {
      return res.status(403).json(errorBody("CORS_FORBIDDEN", "Origin not allowed."));
    }
    if (error instanceof SyntaxError) {
      return res.status(400).json(errorBody("INVALID_JSON", "Invalid JSON body."));
    }
    console.error(`[${req.requestId || "-"}] Request error:`, error.message);
    return res.status(500).json(errorBody("INTERNAL_ERROR", "Internal server error."));
  });

  return app;
}
