import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  calculateUsageCostUsd,
  createLlmBudgetGuard,
  JsonFileBudgetStore,
} from '../src/guard.mjs';

test('calculateUsageCostUsd computes cached vs uncached input + output token cost accurately', () => {
  // 10k input (6k cached @ $0.30/1M = $0.0018, 4k uncached @ $3.00/1M = $0.012) + 1k output @ $15/1M = $0.015 => $0.0288
  const usd = calculateUsageCostUsd({
    model: 'claude-sonnet-4',
    inputTokens: 10_000,
    cachedInputTokens: 6_000,
    outputTokens: 1_000,
  });
  assert.equal(usd, 0.0288);
});

test('createLlmBudgetGuard transitions cleanly: allow -> soft downgrade -> hard 429 block', () => {
  const guard = createLlmBudgetGuard({
    plans: {
      starter: {
        primaryModel: 'gpt-4.1',
        fallbackModel: 'gpt-4.1-mini',
        monthlyUsdCap: 1.0,
        monthlyCallCap: 500,
        softDowngradeRatio: 0.8,
        maxRpm: 100,
      },
    },
  });

  // 1. Fresh user allowed on primary model
  const d1 = guard.preflight({ userId: 'u1', planId: 'starter' });
  assert.equal(d1.action, 'allow');
  assert.equal(d1.model, 'gpt-4.1');

  // Record $0.85 usage (85% of $1.00 cap) -> triggers downgrade to gpt-4.1-mini
  // 100k uncached input ($0.20) + 81.25k output ($0.65) = $0.85
  guard.record({ userId: 'u1', model: 'gpt-4.1', inputTokens: 100_000, outputTokens: 81_250 });
  const d2 = guard.preflight({ userId: 'u1', planId: 'starter' });
  assert.equal(d2.action, 'downgrade');
  assert.equal(d2.model, 'gpt-4.1-mini');

  // Record another $0.20 on mini -> exceeds $1.00 cap -> hard 429 block
  guard.record({ userId: 'u1', model: 'gpt-4.1-mini', inputTokens: 100_000, outputTokens: 100_000 });
  const d3 = guard.preflight({ userId: 'u1', planId: 'starter' });
  assert.equal(d3.action, 'block');
  assert.equal(d3.statusCode, 429);
  assert.equal(d3.reason, 'MONTHLY_USD_BUDGET_EXCEEDED');
});

test('RPM sliding-window limiter blocks burst abuse with retryAfterSec', () => {
  let clock = 1_700_000_000_000;
  const guard = createLlmBudgetGuard({
    plans: {
      free: {
        primaryModel: 'gemini-2.5-flash',
        fallbackModel: null,
        monthlyUsdCap: 10,
        monthlyCallCap: 100,
        maxRpm: 2,
      },
    },
    now: () => clock,
  });

  assert.equal(guard.preflight({ userId: 'u2', planId: 'free' }).action, 'allow');
  clock += 5_000;
  assert.equal(guard.preflight({ userId: 'u2', planId: 'free' }).action, 'allow');
  clock += 5_000;
  const blocked = guard.preflight({ userId: 'u2', planId: 'free' });
  assert.equal(blocked.action, 'block');
  assert.equal(blocked.reason, 'RPM_LIMIT_EXCEEDED');
  assert.ok(blocked.retryAfterSec >= 49 && blocked.retryAfterSec <= 51);

  // After 60s window slides past first request, next call succeeds
  clock += 55_000;
  assert.equal(guard.preflight({ userId: 'u2', planId: 'free' }).action, 'allow');
});

test('JsonFileBudgetStore persists monthly spend across process restarts', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'llm-guard-'));
  const filePath = path.join(tmpDir, 'usage.json');
  try {
    const g1 = createLlmBudgetGuard({ store: new JsonFileBudgetStore(filePath) });
    g1.record({ userId: 'persisted_u', model: 'claude-sonnet-4', inputTokens: 10_000, outputTokens: 1_000 });

    const g2 = createLlmBudgetGuard({ store: new JsonFileBudgetStore(filePath) });
    const check = g2.preflight({ userId: 'persisted_u', planId: 'pro' });
    assert.equal(check.usage.calls, 1);
    assert.ok(check.usage.spentUsd > 0.04);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
