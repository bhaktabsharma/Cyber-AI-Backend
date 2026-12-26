/**
 * In-memory daily global and per-client request & token budgets.
 * Resets automatically on UTC day rollover or process restart.
 */
export class DailyBudgetTracker {
  constructor({
    globalDailyRequests = Number(process.env.GLOBAL_DAILY_REQUEST_LIMIT || 500),
    clientDailyRequests = Number(process.env.CLIENT_DAILY_REQUEST_LIMIT || 60),
    globalDailyTokens = Number(process.env.GLOBAL_DAILY_TOKEN_LIMIT || 500000),
    maxClients = 10000,
  } = {}) {
    this.globalDailyRequests = globalDailyRequests;
    this.clientDailyRequests = clientDailyRequests;
    this.globalDailyTokens = globalDailyTokens;
    this.maxClients = maxClients;
    this.day = this._utcDay();
    this.globalRequests = 0;
    this.globalTokens = 0;
    this.clientRequests = new Map();
  }

  _utcDay() {
    return new Date().toISOString().slice(0, 10);
  }

  _rolloverIfNeeded() {
    const today = this._utcDay();
    if (today !== this.day) {
      this.day = today;
      this.globalRequests = 0;
      this.globalTokens = 0;
      this.clientRequests.clear();
    }
  }

  _secondsUntilUtcMidnight() {
    const now = new Date();
    const next = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
    return Math.max(1, Math.ceil((next - now.getTime()) / 1000));
  }

  checkAndConsume(clientKey) {
    this._rolloverIfNeeded();

    if (this.globalRequests >= this.globalDailyRequests || this.globalTokens >= this.globalDailyTokens) {
      return {
        allowed: false,
        reason: "GLOBAL_DAILY_BUDGET_EXCEEDED",
        retryAfter: this._secondsUntilUtcMidnight(),
      };
    }

    const prev = this.clientRequests.get(clientKey) || 0;
    if (prev >= this.clientDailyRequests) {
      return {
        allowed: false,
        reason: "CLIENT_DAILY_BUDGET_EXCEEDED",
        retryAfter: this._secondsUntilUtcMidnight(),
      };
    }

    if (this.clientRequests.size >= this.maxClients && !this.clientRequests.has(clientKey)) {
      const oldestKey = this.clientRequests.keys().next().value;
      if (oldestKey !== undefined) this.clientRequests.delete(oldestKey);
    }

    this.globalRequests += 1;
    this.clientRequests.set(clientKey, prev + 1);
    return { allowed: true };
  }

  recordTokens(tokens) {
    this._rolloverIfNeeded();
    if (Number.isFinite(tokens) && tokens > 0) {
      this.globalTokens += tokens;
    }
  }
}
