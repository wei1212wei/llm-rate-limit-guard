// Simulates an AI SaaS $20/mo plan defending gross margin against a heavy power user
import { createLlmBudgetGuard } from '../src/guard.mjs';

let simulatedClockMs = Date.UTC(2027, 0, 2, 10, 0, 0);
const guard = createLlmBudgetGuard({
  now: () => simulatedClockMs,
  plans: {
    pro: {
      primaryModel: 'claude-sonnet-4',
      fallbackModel: 'claude-haiku-4.5',
      monthlyUsdCap: 10.0, // Keep >= 50% gross margin floor even on top-10% whales
      monthlyCallCap: 600,
      softDowngradeRatio: 0.8, // Auto-route to Haiku at $8.00 spent
      maxRpm: 60,
    },
  },
});

const userId = 'user_whale_42';
let downgradedAt = null;
let blockedAt = null;

for (let i = 1; i <= 700; i += 1) {
  simulatedClockMs += 5_000; // 1 request every 5s (well under 60 RPM)
  const decision = guard.preflight({ userId, planId: 'pro' });
  if (decision.action === 'block') {
    blockedAt = { call: i, reason: decision.reason, spentUsd: decision.usage.spentUsd };
    break;
  }
  if (decision.action === 'downgrade' && !downgradedAt) {
    downgradedAt = { call: i, model: decision.model, spentUsd: decision.usage.spentUsd };
  }
  guard.record({
    userId,
    model: decision.model,
    inputTokens: 6000,
    cachedInputTokens: 3600,
    outputTokens: 900,
  });
}

console.log(JSON.stringify({ downgradedAt, blockedAt }, null, 2));
if (!downgradedAt || !blockedAt) process.exit(1);
