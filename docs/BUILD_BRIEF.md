# MoneyGuard Labs — build brief

## Portfolio thesis

Three independent, production-shaped systems make autonomous money movement safe before, during, and after a transaction. The language model is allowed to interpret and explain. Deterministic code owns financial decisions, state transitions, and accounting.

## 1. MandateGuard — before money moves

Compile a human's natural-language purchase intent into a signed, machine-checkable mandate. Evaluate every proposed agent action against amount, merchant, category, item, fee, velocity, expiry, delegation, cart-integrity, and revocation rules. Show a tamper-evident decision receipt and exact rule/evidence graph.

Seeded attacks: cart substitution, hidden fee, merchant swap, replay, split-budget evasion, stale price, prompt injection, and revoked consent.

## 2. RailTwin — while money moves

Maintain a live digital twin of payment rails. Detect degradation, diagnose the likely causal dependency, simulate counterfactual route changes, then canary a constrained reroute with circuit breakers and rollback. Never conflate an unknown payment outcome with failure.

Seeded incidents: issuer brownout, webhook lag, retry storm, poisoned telemetry, UPI slow-success, and correlated dual-bank outage.

## 3. ProofRecon — after money moves

Build an immutable temporal finance graph across orders, payment attempts, refunds, settlements, fees, taxes, chargebacks, bank entries, and journals. Match one-to-one and many-to-many flows, explain every unmatched rupee, and propose reversible journal/case actions behind maker-checker approval.

Seeded exceptions: partial settlement, fee/GST/TDS netting, late reversal, duplicate payout, missing UTR, split refund, rounding, and post-close chargeback.

## Shared product requirements

- Works with seeded synthetic data and no API key.
- Every scenario is replayable and deterministic.
- Financial decisions are rule/state-machine/constraint based.
- Evidence and an audit trail are first-class UI, not hidden logs.
- Includes adversarial and extreme-case evaluation scores.
- Responsive, keyboard accessible, and demoable in under three minutes.
- API boundaries are compatible with future Razorpay webhooks/MCP tools.
