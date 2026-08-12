# Architecture

## One lifecycle, three independent engines

```text
human intent              live telemetry             financial records
     │                          │                           │
     ▼                          ▼                           ▼
Mandate compiler ──►      Rail event stream ──►      Temporal graph ──►
Policy evaluator          State + anomaly model      Constraint matcher
     │                          │                           │
     ▼                          ▼                           ▼
signed receipt            canary/rollback plan       reviewed journal/case
```

The React interface is intentionally not the source of truth. Each feature calls a pure TypeScript domain engine. Given the same fixture and engine version, a replay returns the same financial result and evidence ordering. The Express process is a thin deployment/adapter seam; production Razorpay webhooks, MCP calls, or storage can be connected there without moving policy into the UI.

## Why deterministic engines

Financial workflows have hard invariants: a revoked mandate cannot authorize spend, a payment with an unknown outcome cannot be blindly retried, and a journal cannot silently create or destroy value. These are executable constraints, not prompts. MandateGuard includes an optional schema-constrained model extractor for candidate intent fields; it can abstain and cannot weaken an invariant or authorize payment.

## Shared execution contract

Every engine run is designed to expose:

- normalized input and fixture ID;
- engine version and deterministic trace ID;
- decision or proposed action;
- ordered rule/state/constraint evaluations;
- source evidence and human-readable explanation;
- replayable scenario and evaluation metric.

## Production extension points

- Replace fixtures with signed Razorpay webhook and export adapters.
- Persist append-only events and receipts to a durable store.
- Put keys and signing in KMS/HSM infrastructure.
- Use a model only behind a typed extraction schema with abstention.
- Add tenant isolation, RBAC, maker-checker identity, and retention controls.
- Run generated chaos cases against sandbox/test-mode endpoints, never live money by default.
