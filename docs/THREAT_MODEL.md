# Threat model

This prototype models controls; it is not a certified payment or accounting system.

## Protected assets

- User intent and delegated authority
- Merchant money, settlement correctness, and ledger integrity
- Payment state and idempotency history
- Evidence provenance and audit history
- Availability of payment routing

## Main adversaries and failures

| Surface | Threat | Control demonstrated |
|---|---|---|
| Agent commerce | Product text injects tool instructions | Catalog text is data; policy ignores embedded instructions |
| Agent commerce | Cart, merchant, amount, or fee changes after consent | Signed normalized mandate plus cart-integrity checks |
| Agent commerce | Replay or split calls evade a budget | Nonce/idempotency store plus cumulative velocity ledger |
| Agent commerce | Consent is stale or revoked | Expiry and revocation checked at execution time |
| Payment routing | A timeout is treated as a failure and charged twice | `UNKNOWN` state quarantines retries until resolved |
| Payment routing | Noisy/poisoned telemetry triggers a global failover | Multi-signal evidence, confidence floor, bounded canary |
| Payment routing | Alternative rail is correlated with the failing dependency | Dependency graph and counterfactual constraints |
| Reconciliation | Fuzzy match hides a real loss | Confidence thresholds and evidence-linked review queue |
| Reconciliation | One user creates and approves a journal | Maker-checker state machine |
| Reconciliation | Late event rewrites a closed period invisibly | Append-only event plus explicit post-close adjustment |

## Deliberate cuts

- No raw card, bank, PAN, or customer PII is stored.
- No real payment, refund, payout, reroute, or journal is executed.
- Prototype signatures are for integrity demonstration, not a substitute for KMS/HSM-backed asymmetric signing.
- Synthetic scenarios do not establish production detection accuracy.
