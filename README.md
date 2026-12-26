# Cyber AI Backend

A small shared Node.js + Express backend for these GitHub Pages projects:

- HashHunter (`hashhunter`)
- BugBountyArsenal (`bugbountyarsenal`)
- ReconQL (`reconql`)
- CaseFile (`casefile`)
- PayloadsArsenal (`payloadsarsenal`)
- ForensicSOC Arsenal (`forensicsoc`)
- Crawlspace (`crawlspace`)

Uses one OpenRouter API key. No user login, database, Cloudflare, or frontend API key.

## 1. Run locally

Requirements: Node.js 20+.

```bash
npm install
cp .env.example .env
```

Put your OpenRouter key in `.env`, then:

```bash
npm start
```

Health check: `http://localhost:10000/health`

Do not commit `.env`.

## 2. Deploy to Render

1. Create a new GitHub repository named `Cyber-AI-Backend`.
2. Upload these project files to the repository root.
3. In Render, choose **New + → Web Service** and connect that repository.
4. Use:
   - Runtime: Node
   - Build command: `npm install`
   - Start command: `npm start`
   - Health check path: `/health`
5. In Render → Environment, add:
   - `OPENROUTER_API_KEY` = your OpenRouter key
   - `OPENROUTER_MODEL` = `openrouter/free`
   - `MAX_OUTPUT_TOKENS` = `600`
   - `ALLOWED_ORIGINS` = `https://bhaktabsharma.github.io`
6. Deploy. Render will provide a URL similar to `https://cyber-ai-backend.onrender.com`.

Keep the OpenRouter key in Render Environment only. Never put it in GitHub, frontend JavaScript, or a public `.env` file.

## 3. Test the API

Replace the URL with your actual Render service URL:

```bash
curl https://YOUR-SERVICE.onrender.com/health
```

Then:

```bash
curl -X POST https://YOUR-SERVICE.onrender.com/api/ai \
  -H "Content-Type: application/json" \
  -d '{
    "app": "hashhunter",
    "task": "explain",
    "input": "Explain what a SHA-256 hash is."
  }'
```

## 4. Call it from a website

```javascript
const AI_API_URL = "https://YOUR-SERVICE.onrender.com/api/ai";

async function askCyberAI({ app, task, input }) {
  const response = await fetch(AI_API_URL, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ app, task, input })
  });

  const data = await response.json();

  if (!response.ok) {
    throw new Error(data.error || "AI request failed");
  }

  return data.output;
}

// Example:
const answer = await askCyberAI({
  app: "forensicsoc",
  task: "analyze",
  input: { alert: "Paste the alert or log details here" }
});
```

Allowed `app` values:
`hashhunter`, `bugbountyarsenal`, `reconql`, `casefile`,
`payloadsarsenal`, `forensicsoc`, `crawlspace`.

Allowed `task` values:
`explain`, `analyze`, `report`, `summarize`, `learn`.

## Important limitations

- This API has no user authentication, as requested. It is a public endpoint.
- CORS is a browser policy, not authentication. Non-browser clients can call public endpoints directly.
- The included rate limiter is in-memory and per IP. It resets when the process restarts and is not shared across multiple Render instances.
- Render free web services may spin down after inactivity, so the first request after idle time can be slow.
- OpenRouter free-model quotas are account-wide and controlled by OpenRouter; seven sites do not receive seven separate quotas.
- Never send passwords, private tokens, API keys, or unnecessary sensitive evidence to an AI model.
- Treat AI output as assistance, not verified security evidence.

## API response shape

Success:

```json
{
  "success": true,
  "app": "hashhunter",
  "task": "explain",
  "model": "model-id",
  "output": "AI response text",
  "usage": {}
}
```

## Safeguards & Budgets

- **Daily budgets:** Global (`GLOBAL_DAILY_REQUEST_LIMIT`, `GLOBAL_DAILY_TOKEN_LIMIT`) and per-client (`CLIENT_DAILY_REQUEST_LIMIT`) limits return `429` with `Retry-After`.
- **Redaction:** Common secret/key patterns are redacted from `input` before forwarding, and upstream error messages are mapped to stable error codes without leaking provider internals.
- **Readiness:** `GET /ready` checks configuration without calling OpenRouter.
- **Tests:** `npm test` runs `node --test tests/*.test.js` with mocked `fetch`.

### ☕ Support This Project

If you find this project useful, consider supporting its development. Support is optional and helps maintain the project and create more free open-source cybersecurity and developer tools.

[![Buy Me a Coffee](https://cdn.buymeacoffee.com/buttons/v2/default-yellow.png)](https://www.buymeacoffee.com/bhaktabsharma)

[Buy me a coffee](https://www.buymeacoffee.com/bhaktabsharma)

[![GitHub Sponsors](https://img.shields.io/badge/Sponsor-GitHub%20Sponsors-EA4AAA?logo=githubsponsors&logoColor=white)](https://github.com/sponsors/bhaktabsharma)
