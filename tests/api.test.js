import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { createApp } from "../src/app.js";
import { DailyBudgetTracker } from "../src/limits.js";

function startTestServer(app) {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      resolve({ server, baseUrl: `http://127.0.0.1:${addr.port}` });
    });
  });
}

test("health and readiness endpoints work without calling provider", async () => {
  const prevKey = process.env.OPENROUTER_API_KEY;
  delete process.env.OPENROUTER_API_KEY;
  const app = createApp();
  const { server, baseUrl } = await startTestServer(app);
  try {
    const h = await fetch(`${baseUrl}/health`);
    assert.equal(h.status, 200);
    assert.equal((await h.json()).status, "ok");

    const r1 = await fetch(`${baseUrl}/ready`);
    assert.equal(r1.status, 503);

    process.env.OPENROUTER_API_KEY = "test_key";
    const r2 = await fetch(`${baseUrl}/ready`);
    assert.equal(r2.status, 200);
  } finally {
    if (prevKey === undefined) delete process.env.OPENROUTER_API_KEY;
    else process.env.OPENROUTER_API_KEY = prevKey;
    server.close();
  }
});

test("validation rejects invalid app, task, and oversized input", async () => {
  process.env.OPENROUTER_API_KEY = "test_key";
  const app = createApp({ rateLimitMax: 100 });
  const { server, baseUrl } = await startTestServer(app);
  try {
    const badApp = await fetch(`${baseUrl}/api/ai`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ app: "evil", task: "explain", input: "hi" }),
    });
    assert.equal(badApp.status, 400);
    assert.equal((await badApp.json()).errorDetail.code, "INVALID_APP");

    const badInput = await fetch(`${baseUrl}/api/ai`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ app: "hashhunter", task: "explain", input: "x".repeat(10001) }),
    });
    assert.equal(badInput.status, 413);
  } finally {
    delete process.env.OPENROUTER_API_KEY;
    server.close();
  }
});

test("secret redaction strips API keys before forwarding and upstream errors are redacted", async () => {
  process.env.OPENROUTER_API_KEY = "test_key";
  let forwardedBody = null;

  const mockFetch = async (_url, opts) => {
    forwardedBody = JSON.parse(opts.body);
    return new Response(
      JSON.stringify({ error: { message: "secret internal upstream stack trace sk-live-secret1234567890" } }),
      { status: 500, headers: { "Content-Type": "application/json" } }
    );
  };

  const app = createApp({ fetchImpl: mockFetch, rateLimitMax: 100 });
  const { server, baseUrl } = await startTestServer(app);
  try {
    const res = await fetch(`${baseUrl}/api/ai`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        app: "hashhunter",
        task: "explain",
        input: "Check key sk-abcdefghijklmnopqrstuvwxyz123456",
      }),
    });
    assert.equal(res.status, 502);
    const body = await res.json();
    assert.doesNotMatch(body.error, /sk-live-secret/);
    assert.equal(body.errorDetail.code, "UPSTREAM_ERROR");
    const userMsg = forwardedBody.messages[1].content;
    assert.doesNotMatch(userMsg, /sk-abcdefghijklmnopqrstuvwxyz/);
    assert.match(userMsg, /\[REDACTED_API_KEY\]/);
  } finally {
    delete process.env.OPENROUTER_API_KEY;
    server.close();
  }
});

test("daily budget enforces cap with 429 and Retry-After", async () => {
  process.env.OPENROUTER_API_KEY = "test_key";
  const mockFetch = async () =>
    new Response(
      JSON.stringify({
        model: "google/gemma-4-26b-a4b-it:free",
        choices: [{ message: { content: "Safe response" } }],
        usage: { total_tokens: 42 },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );

  const tracker = new DailyBudgetTracker({ globalDailyRequests: 2, clientDailyRequests: 2 });
  const app = createApp({ fetchImpl: mockFetch, budgetTracker: tracker, rateLimitMax: 100 });
  const { server, baseUrl } = await startTestServer(app);
  try {
    for (let i = 0; i < 2; i++) {
      const ok = await fetch(`${baseUrl}/api/ai`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ app: "hashhunter", task: "explain", input: "hello" }),
      });
      assert.equal(ok.status, 200);
    }
    const over = await fetch(`${baseUrl}/api/ai`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ app: "hashhunter", task: "explain", input: "hello" }),
    });
    assert.equal(over.status, 429);
    assert.ok(Number(over.headers.get("retry-after")) >= 1);
  } finally {
    delete process.env.OPENROUTER_API_KEY;
    server.close();
  }
});
