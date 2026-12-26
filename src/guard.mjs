// Zero-Dependency Per-User LLM Cost Budget, Fair-Use Cap, Auto-Downgrade & RPM Limiter (Node 18+, MIT)
import fs from 'node:fs';

export const DEFAULT_MODEL_RATES = {
  'claude-sonnet-4': { inputPer1M: 3.0, cachedInputPer1M: 0.3, outputPer1M: 15.0 },
  'claude-haiku-4.5': { inputPer1M: 1.0, cachedInputPer1M: 0.1, outputPer1M: 5.0 },
  'gpt-4.1': { inputPer1M: 2.0, cachedInputPer1M: 0.5, outputPer1M: 8.0 },
  'gpt-4.1-mini': { inputPer1M: 0.4, cachedInputPer1M: 0.1, outputPer1M: 1.6 },
  'gemini-2.5-pro': { inputPer1M: 1.25, cachedInputPer1M: 0.31, outputPer1M: 10.0 },
  'gemini-2.5-flash': { inputPer1M: 0.3, cachedInputPer1M: 0.075, outputPer1M: 2.5 },
  'deepseek-v3': { inputPer1M: 0.27, cachedInputPer1M: 0.07, outputPer1M: 1.1 },
};

export function calculateUsageCostUsd({
  model,
  inputTokens = 0,
  cachedInputTokens = 0,
  outputTokens = 0,
  rates = DEFAULT_MODEL_RATES,
}) {
  const rate = rates[model];
  if (!rate) {
    throw new Error(`Unknown LLM model "${model}". Pass custom rates or use a built-in model ID.`);
  }
  const cached = Math.min(Math.max(0, cachedInputTokens), Math.max(0, inputTokens));
  const uncached = Math.max(0, inputTokens - cached);
  const out = Math.max(0, outputTokens);

  const cost =
    (uncached / 1_000_000) * rate.inputPer1M +
    (cached / 1_000_000) * (rate.cachedInputPer1M ?? rate.inputPer1M) +
    (out / 1_000_000) * rate.outputPer1M;
  return Number(cost.toFixed(8));
}

export function getMonthPeriodKey(nowMs = Date.now()) {
  const d = new Date(nowMs);
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function getNextMonthResetIso(nowMs = Date.now()) {
  const d = new Date(nowMs);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1, 0, 0, 0)).toISOString();
}

export class MemoryBudgetStore {
  constructor() {
    this.buckets = new Map();
    this.rpmLogs = new Map();
  }

  getUsage(userId, periodKey) {
    return this.buckets.get(`${userId}:${periodKey}`) || { calls: 0, spentUsd: 0, inputTokens: 0, outputTokens: 0 };
  }

  recordUsage(userId, periodKey, delta) {
    const k = `${userId}:${periodKey}`;
    const cur = this.getUsage(userId, periodKey);
    const next = {
      calls: cur.calls + (delta.calls || 0),
      spentUsd: Number((cur.spentUsd + (delta.spentUsd || 0)).toFixed(8)),
      inputTokens: cur.inputTokens + (delta.inputTokens || 0),
      outputTokens: cur.outputTokens + (delta.outputTokens || 0),
    };
    this.buckets.set(k, next);
    return next;
  }

  checkAndPushRpm(userId, maxRpm, nowMs) {
    if (!maxRpm || maxRpm <= 0) return { allowed: true, retryAfterSec: 0 };
    const cutoff = nowMs - 60_000;
    const prev = (this.rpmLogs.get(userId) || []).filter((ts) => ts > cutoff);
    if (prev.length >= maxRpm) {
      const oldest = prev[0];
      const retryAfterSec = Math.max(1, Math.ceil((oldest + 60_000 - nowMs) / 1000));
      this.rpmLogs.set(userId, prev);
      return { allowed: false, retryAfterSec };
    }
    prev.push(nowMs);
    this.rpmLogs.set(userId, prev);
    return { allowed: true, retryAfterSec: 0 };
  }
}

export class JsonFileBudgetStore extends MemoryBudgetStore {
  constructor(filePath) {
    super();
    this.filePath = filePath;
    if (fs.existsSync(filePath)) {
      try {
        const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
        for (const [k, v] of Object.entries(raw || {})) {
          this.buckets.set(k, v);
        }
      } catch {
        // Start clean if file is empty or corrupt
      }
    }
  }

  recordUsage(userId, periodKey, delta) {
    const next = super.recordUsage(userId, periodKey, delta);
    const obj = Object.fromEntries(this.buckets.entries());
    fs.writeFileSync(this.filePath, JSON.stringify(obj, null, 2) + '\n', 'utf8');
    return next;
  }
}

export function createLlmBudgetGuard({
  plans = {
    pro: {
      primaryModel: 'claude-sonnet-4',
      fallbackModel: 'claude-haiku-4.5',
      monthlyUsdCap: 12.0,
      monthlyCallCap: 600,
      softDowngradeRatio: 0.8,
      maxRpm: 20,
    },
  },
  rates = DEFAULT_MODEL_RATES,
  store = new MemoryBudgetStore(),
  now = () => Date.now(),
} = {}) {
  function preflight({ userId, planId = 'pro' }) {
    const plan = plans[planId];
    if (!plan) {
      throw new Error(`Unknown plan "${planId}"`);
    }
    const nowMs = now();
    const periodKey = getMonthPeriodKey(nowMs);
    const resetAt = getNextMonthResetIso(nowMs);

    // 1. Burst RPM check
    const rpm = store.checkAndPushRpm(userId, plan.maxRpm, nowMs);
    if (!rpm.allowed) {
      return {
        action: 'block',
        statusCode: 429,
        reason: 'RPM_LIMIT_EXCEEDED',
        retryAfterSec: rpm.retryAfterSec,
        model: null,
        resetAt,
        usage: store.getUsage(userId, periodKey),
      };
    }

    const usage = store.getUsage(userId, periodKey);
    const usdRatio = plan.monthlyUsdCap > 0 ? usage.spentUsd / plan.monthlyUsdCap : 0;
    const callRatio = plan.monthlyCallCap > 0 ? usage.calls / plan.monthlyCallCap : 0;
    const maxRatio = Math.max(usdRatio, callRatio);

    // 2. Hard monthly cap -> block (429) to prevent negative-margin whales
    if (maxRatio >= 1.0) {
      return {
        action: 'block',
        statusCode: 429,
        reason: usdRatio >= 1.0 ? 'MONTHLY_USD_BUDGET_EXCEEDED' : 'MONTHLY_CALL_CAP_EXCEEDED',
        model: null,
        resetAt,
        usage,
        utilizationPct: Math.round(maxRatio * 100),
      };
    }

    // 3. Soft threshold (e.g. 80%) -> gracefully downgrade to mini/Flash fallback model
    const soft = plan.softDowngradeRatio ?? 0.8;
    if (plan.fallbackModel && maxRatio >= soft) {
      return {
        action: 'downgrade',
        statusCode: 200,
        reason: 'SOFT_BUDGET_DOWNGRADE',
        model: plan.fallbackModel,
        primaryModel: plan.primaryModel,
        resetAt,
        usage,
        utilizationPct: Math.round(maxRatio * 100),
      };
    }

    // 4. Normal allow on primary model
    return {
      action: 'allow',
      statusCode: 200,
      reason: 'WITHIN_BUDGET',
      model: plan.primaryModel,
      resetAt,
      usage,
      utilizationPct: Math.round(maxRatio * 100),
    };
  }

  function record({ userId, model, inputTokens = 0, cachedInputTokens = 0, outputTokens = 0 }) {
    const nowMs = now();
    const periodKey = getMonthPeriodKey(nowMs);
    const spentUsd = calculateUsageCostUsd({ model, inputTokens, cachedInputTokens, outputTokens, rates });
    const usage = store.recordUsage(userId, periodKey, {
      calls: 1,
      spentUsd,
      inputTokens,
      outputTokens,
    });
    return { spentUsd, periodKey, usage };
  }

  return { preflight, record, store };
}
