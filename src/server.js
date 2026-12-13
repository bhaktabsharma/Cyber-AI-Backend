import express from "express";
import cors from "cors";
import helmet from "helmet";
import rateLimit from "express-rate-limit";
import { buildMessages } from "./prompts.js";

const app = express();
const PORT = Number(process.env.PORT || 10000);
const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";

const allowedApps = new Set([
  "hashhunter",
  "bugbountyarsenal",
  "reconql",
  "casefile",
  "payloadsarsenal",
  "forensicsoc",
  "crawlspace"
]);

const allowedTasks = new Set(["explain", "analyze", "report", "summarize", "learn"]);

const allowedOrigins = (process.env.ALLOWED_ORIGINS ||
  "https://bhaktabsharma.github.io,http://localhost:5500,http://127.0.0.1:5500")
  .split(",")
  .map(value => value.trim())
  .filter(Boolean);

app.set("trust proxy", 1);
app.use(helmet());
app.use(cors({
  origin(origin, callback) {
    // Non-browser clients may omit Origin. CORS is not authentication.
    if (!origin || allowedOrigins.includes(origin)) return callback(null, true);
    return callback(new Error("Origin not allowed by CORS."));
  },
  methods: ["GET", "POST", "OPTIONS"],
  allowedHeaders: ["Content-Type"]
}));
app.use(express.json({ limit: "16kb" }));

const aiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: 8,
  standardHeaders: "draft-7",
  legacyHeaders: false,
  message: {
    error: "Rate limit reached. Please wait a minute and try again."
  }
});

app.get("/", (_req, res) => {
  res.json({
    name: "Cyber AI Backend",
    status: "online",
    endpoints: ["/health", "/api/ai"]
  });
});

app.get("/health", (_req, res) => {
  res.status(200).json({ status: "ok" });
});

app.post("/api/ai", aiLimiter, async (req, res) => {
  try {
    if (!process.env.OPENROUTER_API_KEY) {
      return res.status(503).json({ error: "AI service is not configured." });
    }

    const { app: appName, task, input } = req.body ?? {};

    if (typeof appName !== "string" || !allowedApps.has(appName)) {
      return res.status(400).json({ error: "Invalid app name." });
    }

    if (typeof task !== "string" || !allowedTasks.has(task)) {
      return res.status(400).json({ error: "Invalid task." });
    }

    if (input === undefined || input === null) {
      return res.status(400).json({ error: "Input is required." });
    }

    const inputText = typeof input === "string" ? input : JSON.stringify(input);
    if (inputText.length > 10000) {
      return res.status(413).json({ error: "Input is too large. Maximum is 10,000 characters." });
    }

    const messages = buildMessages({ app: appName, task, input });
    const model = process.env.OPENROUTER_MODEL || "openrouter/free";
    const maxTokens = Math.min(
      Math.max(Number(process.env.MAX_OUTPUT_TOKENS || 1800), 200),
      4000
    );

    async function requestOpenRouter(targetModel) {
      const upstream = await fetch(OPENROUTER_URL, {
        method: "POST",
        headers: {
          "Authorization": `Bearer ${process.env.OPENROUTER_API_KEY}`,
          "Content-Type": "application/json",
          "X-Title": "Cyber Intelligence AI Core"
        },
        body: JSON.stringify({
          model: targetModel,
          messages,
          max_tokens: maxTokens,
          temperature: 0.3
        }),
        signal: AbortSignal.timeout(60000)
      });
      const data = await upstream.json().catch(() => ({}));
      return { upstream, data };
    }

    let { upstream, data } = await requestOpenRouter(model);

    if (!upstream.ok) {
      const message = data?.error?.message || "The AI provider request failed.";
      // Do not expose credentials or full upstream request details.
      return res.status(upstream.status === 429 ? 429 : 502).json({
        error: message,
        providerStatus: upstream.status
      });
    }

    let content = data?.choices?.[0]?.message?.content?.trim();
    // Reasoning models can exhaust max_tokens on internal thinking; fall back to openrouter/free if empty.
    if (!content && model !== "openrouter/free") {
      const fallback = await requestOpenRouter("openrouter/free");
      if (fallback.upstream.ok) {
        const fbContent = fallback.data?.choices?.[0]?.message?.content?.trim();
        if (fbContent) {
          data = fallback.data;
          content = fbContent;
        }
      }
    }

    if (!content) {
      return res.status(502).json({ error: "The AI provider returned an empty response." });
    }

    return res.json({
      success: true,
      app: appName,
      task,
      model: data.model || model,
      output: content,
      usage: data.usage || null
    });
  } catch (error) {
    const isTimeout = error?.name === "TimeoutError" || error?.name === "AbortError";
    console.error("AI request error:", isTimeout ? "Provider request timed out." : error.message);
    return res.status(isTimeout ? 504 : 500).json({
      error: isTimeout ? "AI provider timed out. Please try again." : "Internal server error."
    });
  }
});

// Consistent JSON errors for malformed JSON and rejected CORS origins.
app.use((error, _req, res, _next) => {
  if (error?.type === "entity.too.large") {
    return res.status(413).json({ error: "Request body is too large." });
  }
  if (error?.message === "Origin not allowed by CORS.") {
    return res.status(403).json({ error: "Origin not allowed." });
  }
  if (error instanceof SyntaxError) {
    return res.status(400).json({ error: "Invalid JSON body." });
  }
  console.error("Request error:", error.message);
  return res.status(500).json({ error: "Internal server error." });
});

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Cyber AI Backend listening on port ${PORT}`);
});
