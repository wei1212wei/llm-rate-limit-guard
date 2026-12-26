# llm-rate-limit-guard (Zero-Dependency AI SaaS Cost & Whale Protection Middleware, Node 18+, MIT)

[![CI](https://github.com/wei1212wei/llm-rate-limit-guard/actions/workflows/ci.yml/badge.svg)](https://github.com/wei1212wei/llm-rate-limit-guard/actions/workflows/ci.yml)

Stop heavy top-10% power users from turning your `$20/mo` flat-rate AI SaaS plan negative — with **0 runtime npm dependencies** (`0` Redis required to start, pure Node.js 18+ ES module).

- **Model Your Exact Margin & Fair-Use Cap First (100% Browser-Local):** [AI SaaS Pricing, LLM Gross Margin & Power-User Cap Calculator](https://wei1212wei.github.io/ai-saas-pricing-calc/)
- **Count Prompt Tokens & Cache Savings:** [LLM Token Counter & API Cost Calculator](https://wei1212wei.github.io/llm-token-cost-calculator/)
- **All 30 Free Zero-Backend Dev Tools:** https://wei1212wei.github.io/

---

## What It Enforces in `<1ms` (Zero Dependencies)

1. **Per-User Monthly Dollar & Call Caps:** Tracks exact token spend across Claude Sonnet 4 / Haiku 4.5, GPT-4.1 / mini, Gemini 2.5 Pro / Flash, DeepSeek V3 (including cached input discounts!) and returns a clean `429` JSON block with `resetAt` before any user goes underwater.
2. **Automatic Soft-Threshold Model Downgrade:** At `80%` of a user's monthly budget (`softDowngradeRatio`), seamlessly routes requests from your flagship model (`claude-sonnet-4` / `gpt-4.1`) to a fast low-cost fallback (`claude-haiku-4.5` / `gpt-4.1-mini` / `gemini-2.5-flash`) instead of slamming users into a hard wall.
3. **Sliding-Window RPM Burst Limiter:** Blocks scripted scraping or runaway loops with accurate `retryAfterSec`.
4. **Zero-Infra Persistence:** Includes both `MemoryBudgetStore` and crash-safe `JsonFileBudgetStore` (plus a clean 3-method interface to plug in Redis/Postgres later).

---

## 20-Second Quickstart

```bash
# 1. Clone (zero npm install!)
git clone https://github.com/wei1212wei/llm-rate-limit-guard.git
cd llm-rate-limit-guard

# 2. Run unit tests & whale-protection simulation (Node 18+)
npm test
npm run demo
```

```js
import { createLlmBudgetGuard } from './src/guard.mjs';

const guard = createLlmBudgetGuard({
  plans: {
    pro: {
      primaryModel: 'claude-sonnet-4',
      fallbackModel: 'claude-haiku-4.5',
      monthlyUsdCap: 10.0,
      monthlyCallCap: 600,
      softDowngradeRatio: 0.8,
      maxRpm: 20,
    },
  },
});

const decision = guard.preflight({ userId: req.user.id, planId: 'pro' });
if (decision.action === 'block') return res.status(429).json(decision);

const llmRes = await callModel(decision.model, req.body.prompt);
guard.record({
  userId: req.user.id,
  model: decision.model,
  inputTokens: llmRes.usage.input_tokens,
  cachedInputTokens: llmRes.usage.cache_read_input_tokens,
  outputTokens: llmRes.usage.output_tokens,
});
```

---

## Full Zero-Dependency MIT Dev Starter Suite (All 9 Green CI)

| Repository | Purpose |
| :--- | :--- |
| [llm-rate-limit-guard](https://github.com/wei1212wei/llm-rate-limit-guard) | Per-user LLM dollar/call caps, automatic mini/Flash downgrade & RPM burst limiter |
| [llm-structured-output-starter](https://github.com/wei1212wei/llm-structured-output-starter) | Zero-dep LLM JSON extractor, strict schema validator & retry-with-repair harness |
| [mcp-ci-inspector](https://github.com/wei1212wei/mcp-ci-inspector) | Zero-dep stdio MCP server CI auditor (`stdout` framing, `DeprecationWarning` & secret leaks, `v1.1.0`) |
| [mcp-server-minimal-starter](https://github.com/wei1212wei/mcp-server-minimal-starter) | Pure Node 18+ JSON-RPC 2.0 stdio MCP server (`0` npm deps) with E2E stdio tests |
| [git-agent-hooks](https://github.com/wei1212wei/git-agent-hooks) | Native `.githooks` (`pre-commit` secrets/conflicts + `pre-push` main guard — zero Husky) |
| [claude-code-guardrails-kit](https://github.com/wei1212wei/claude-code-guardrails-kit) | Hardened `.claude/settings.json` + fail-closed `guard-bash.sh` & `guard-main-push.sh` (`v1.0.1`) |
| [llm-prompt-eval-starter](https://github.com/wei1212wei/llm-prompt-eval-starter) | Zero-dep LLM prompt regression runner with hard-fail `assert` vs soft `warn` (`v1.1.0`) |
| [ai-context-budget-cli](https://github.com/wei1212wei/ai-context-budget-cli) | Terminal & CI repo LLM token budget, agent-rule bloat & secret-leak auditor |
| [chrome-mv3-zero-backend-starter](https://github.com/wei1212wei/chrome-mv3-zero-backend-starter) | Review-friendly Chrome MV3 boilerplate + `privacy.html` + CWS preflight CLI |

---

## Shipping a Zero-Backend Indie App or Paid Chrome Extension?

Keep infra at `$0/mo` with our **[Zero-Backend Indie Shipping Kit](https://weiwave3.gumroad.com/l/zero-backend-kit/LAUNCH25)** (**$6.75 one-time** — 25% off $9 with code `LAUNCH25`), or grab our **[2026 AI Coding Agent Playbook & 50-Prompt Vault](https://weiwave3.gumroad.com/l/ai-coding-vault/LAUNCH25)** (**$3.75 one-time** with code `LAUNCH25`).

*(Free `$0+` Starter Pack also available at https://weiwave3.gumroad.com/l/dpxrvc)*

## License
MIT
