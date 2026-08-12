# Final submission review

Reviewed against a 100-point rubric derived from the live Razorpay AI Builders brief and Typeform.

| Dimension | Weight | MandateGuard | RailTwin | ProofRecon |
|---|---:|---:|---:|---:|
| Real problem fidelity and evidence | 20 | 18 | 19 | 18 |
| Working end-to-end proof | 20 | 20 | 19 | 20 |
| AI-native technical depth | 15 | 14 | 14 | 12 |
| Reliability, security, extreme cases | 15 | 15 | 15 | 14 |
| Originality and memorable demo | 10 | 9 | 9 | 8 |
| Plausible Razorpay impact | 10 | 9 | 10 | 9 |
| Source quality and reproducibility | 5 | 5 | 5 | 5 |
| Product clarity and polish | 5 | 5 | 5 | 5 |
| **Total** | **100** | **95** | **96** | **91** |

## Decision

Submit **MandateGuard** as the flagship despite RailTwin's one-point rubric lead. It communicates the idea and first adversarial result faster, directly addresses the emerging agent identity/authority/intent problem, and supports the strongest 300-character story. RailTwin is the technical-depth reveal; ProofRecon demonstrates RazorpayX/finance range.

## Verified

- Clean production build and full TypeScript check.
- Deterministic engine tests plus typed model-boundary tests.
- Dependency audit at zero known vulnerabilities.
- No-login seeded demos; no credentials or external model required.
- Desktop and mobile browser inspection.
- Clean-browser console contains no application error.
- Mandate safe, block, review, replay, and tamper paths.
- Rail shadow simulation, unknown-state suppression, canary guardrails, and rollback tests.
- Recon exact/fuzzy/many-to-many matching and maker-checker-post-reversal flow.

## Honest remaining limits

- Public research has not yet been validated through a Razorpay employee interview.
- Live adapters and real-money writes are deliberately absent.
- Synthetic evals prove deterministic behavior against defined fixtures, not real-world model or fraud accuracy.
- A two-minute screen recording still needs the applicant's narration after deployment.
