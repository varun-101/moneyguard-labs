# Problem research

Research was performed from public sources on 13 August 2026. These are product hypotheses, not claims based on private Razorpay information or fabricated employee interviews.

## What the application rewards

The [AI Builders page](https://razorpay.com/ai-builders/) asks for working AI systems that turn ambiguous payment, revenue, operations, and other problems into agent loops. The live application asks for one best fresh build, a clickable demo, public source, and a 300-character story, while explicitly prioritizing core logic over surface polish.

## Why these problems

Razorpay's [Agentic Platform](https://razorpay.com/blog/razorpay-agentic-platform/) and [Agent Studio](https://razorpay.com/blog/razorpay-agent-studio-principles-guardrails-and-merchant-control/) already cover conversational onboarding, integration, dashboard operations, recovery, disputes, and merchant-defined agent guardrails. Its public MCP tool reference deliberately keeps sensitive write tools more constrained. The interesting next layer is assurance: proving that autonomous actions remain inside intent, payment state remains correct during partial failures, and post-payment books remain explainable.

Razorpay has also written that reconciliation remains operationally expensive and heterogeneous in [its smarter reconciliation analysis](https://razorpay.com/blog/3-signs-your-business-needs-smarter-reconciliation/), while [Smart Collect 2.0](https://razorpay.com/blog/razorpayx-smart-collect-2-0-instant-collections-automated-reconciliation-redefine-your-bank-transfers/) demonstrates the value of automatic attribution and real-time callbacks.

## Competitive pressure

- [Stripe Agentic Commerce Suite](https://stripe.com/blog/agentic-commerce-suite) already covers discovery, checkout, payments, fraud, and bounded Shared Payment Tokens. This supports going beyond a checkout clone into semantic intent enforcement.
- [Stripe's integration-agent benchmark](https://stripe.com/en-sk/blog/can-ai-agents-build-real-stripe-integrations) argues that a mostly correct payment integration is still failure. That motivates replayable state-machine and adversarial evaluation.
- [Adyen's 2026 fraud report](https://www.adyen.com/knowledge-hub/fraud-report-2026) identifies agent identity, authority, and adherence to user intent as distinct emerging trust questions.
- [Cashfree's MCP launch](https://www.cashfree.com/blog/ai-native-payments-mcp-server/) makes a thin “chat with payments” wrapper non-differentiated.
- [PhonePe's integration agent](https://www.phonepe.com/press/phonepe-introduces-ai-powered-integration-layer-for-merchants/) and AI payment-page releases similarly crowd generic integration and page-generation concepts.

No claim is made that a competitor lacks a private capability. The differentiation described here is a synthesis of publicly visible product positioning.

## Five questions for real merchant/employee validation

1. Which payment unknown-state or webhook ordering issue consumes the most engineering time today?
2. What prevents sensitive MCP write tools from being safely exposed remotely?
3. In incident review, which evidence sources are hardest to correlate and trust?
4. Which reconciliation exceptions still require spreadsheet or bank-portal investigation after automated matching?
5. What false-positive cost would make an intent firewall or automated reroute unacceptable?
