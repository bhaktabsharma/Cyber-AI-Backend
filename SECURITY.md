# Security Policy

- Do not commit `.env` or OpenRouter API keys.
- Inputs sent to `/api/ai` are scanned for common secret patterns before forwarding, and upstream errors are redacted before returning to clients.
- Report security issues privately via GitHub Security Advisories.
