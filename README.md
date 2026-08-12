# MoneyGuard Labs

Three working AI systems for safe autonomous money movement—before, during, and after a payment.

**[Try the live flagship](https://razorpaycompetition.vercel.app/mandate)** · [RailTwin](https://razorpaycompetition.vercel.app/rail) · [ProofRecon](https://razorpaycompetition.vercel.app/recon)

The flagship, **MandateGuard**, compiles natural-language intent into a signed payment mandate and evaluates agent actions against deterministic policy. **RailTwin** diagnoses and safely rehearses payment-routing changes. **ProofRecon** traces every rupee across orders, settlements, refunds, bank entries, and journals.

This is fresh prototype work for the Razorpay AI Builders application. It uses synthetic fixtures, makes no claim of production deployment, and needs no Razorpay or model-provider credentials.

## Run it

Requirements: Node.js 22 or newer.

```bash
npm install
npm run dev
```

Open `http://localhost:5173`. The simulation API runs at `http://localhost:8799`. All core engines also run in-browser, so a demo does not become a missing-key screen if the API is unavailable.

```bash
npm test       # deterministic engine and edge-case tests
npm run build  # type-check and production bundle
npm run check  # both
```

## The three prototypes

### MandateGuard — before

An intent firewall between an AI agent and a payment provider. It keeps interpretation separate from enforcement: natural language produces a structured mandate; hard code validates delegation, merchant, items, category, amount, fees, expiry, velocity, cart integrity, revocation, and replay. Every result includes a tamper-evident receipt and evidence trace.

Demo scenarios include a safe purchase, hidden-fee injection, merchant swap, stale price, replay, prompt injection in catalog content, and splitting one disallowed spend across smaller calls.

### RailTwin — during

An event-driven digital twin for payment reliability. It detects a rail regression, ranks causal hypotheses against topology and deployment evidence, simulates counterfactual route changes, and permits only a bounded canary with rollback conditions. `UNKNOWN` is a first-class payment state and is never retried as if it were a clean failure.

Demo incidents include an issuer brownout, delayed UPI success, retry storm, poisoned telemetry, webhook lag, and correlated bank outage.

### ProofRecon — after

An immutable temporal finance graph and continuous-close engine. It performs exact, aggregate, and scored matching before ranking exceptions by root cause. Proposed journals are reversible and cannot post without maker-checker approval. Every total links back to source records.

Demo books include batched settlement net of fees/GST/TDS, partial refund, duplicate payout, missing UTR, late reversal after close, rounding, and chargeback.

## Engineering stance

- **AI is not the financial control plane.** A model may extract intent or explain evidence; deterministic engines own authorization, payment state, routing constraints, and journals.
- **Failures are the product surface.** The seeded gallery emphasizes ambiguity, attacks, retries, partial failure, and recovery rather than a decorative happy path.
- **No unverifiable magic.** Every decision is replayable from inputs, rules, source rows, and engine version.
- **Safe by default.** High-risk actions are review-only, signatures bind mandate contents, idempotency blocks replay, and unknown outcomes stop retries.
- **Honest prototype boundaries.** Fixtures are synthetic; signing is demonstrative; real-money writes are intentionally absent.

See [architecture](docs/ARCHITECTURE.md), [threat model](docs/THREAT_MODEL.md), [research notes](docs/RESEARCH.md), and [submission packet](docs/SUBMISSION.md).

## Repository map

```text
src/core/                 deterministic domain engines
src/client/features/      three interactive product surfaces
src/server/               health and future adapter boundary
src/shared/               cross-engine contracts
tests/                    adversarial and edge-case tests
docs/                     architecture, research, threats, submission
```

## License

MIT. Synthetic merchant and transaction data only.
