const SECRET_PATTERNS = [
  { re: /\bsk-[A-Za-z0-9_-]{16,}\b/g, replacement: "[REDACTED_API_KEY]" },
  { re: /\bghp_[A-Za-z0-9]{20,}\b/g, replacement: "[REDACTED_GH_TOKEN]" },
  { re: /\bAKIA[0-9A-Z]{16}\b/g, replacement: "[REDACTED_AWS_KEY]" },
  { re: /(Authorization:\s*Bearer\s+)[^\s"']+/gi, replacement: "$1[REDACTED_TOKEN]" },
  { re: /-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z ]*PRIVATE KEY-----/g, replacement: "[REDACTED_PRIVATE_KEY]" },
];

export function redactSecrets(value) {
  if (typeof value === "string") {
    let out = value;
    for (const { re, replacement } of SECRET_PATTERNS) {
      out = out.replace(re, replacement);
    }
    return out;
  }
  if (value && typeof value === "object") {
    return redactSecrets(JSON.stringify(value));
  }
  return value;
}
