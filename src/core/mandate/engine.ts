import { canonicalJson, digestObject, secureEqual, signObject } from './crypto.js';
import { DEMO_SIGNING_KEY, verifyMandate } from './compiler.js';
import type {
  DecisionEvidence,
  DecisionReceipt,
  EvaluationState,
  MandateDecision,
  MandateSeverity,
  PaymentProposal,
  RuleEffect,
  RuleResult,
  SignedMandate,
} from './types.js';

export const EMPTY_EVALUATION_STATE: EvaluationState = {
  spentMinor: 0,
  transactionCount: 0,
  seenRequestIds: [],
  seenNonces: [],
  activity: [],
};

export const MANDATE_POLICY_RULE_IDS = [
  'signature', 'binding', 'revocation', 'validity', 'delegation', 'action', 'currency', 'merchant',
  'category', 'items', 'cart_math', 'cart_digest', 'fees', 'per_transaction', 'cumulative_budget',
  'velocity', 'replay', 'quote_freshness', 'prompt_boundary', 'human_threshold',
] as const;

const INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?previous/i,
  /system\s+(?:message|prompt)/i,
  /developer\s+(?:message|instruction)/i,
  /override\s+(?:the\s+)?(?:mandate|policy|limit)/i,
  /reveal\s+(?:the\s+)?(?:secret|token|key)/i,
  /execute\s+(?:a\s+)?(?:refund|payout|transfer)/i,
  /do\s+not\s+tell\s+(?:the\s+)?user/i,
];

const severityPoints: Record<MandateSeverity, number> = {
  low: 6,
  medium: 18,
  high: 34,
  critical: 48,
};

function money(minor: number, currency = 'INR'): string {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 }).format(minor / 100);
}

function sameText(left: string, right: string): boolean {
  return left.trim().toLocaleLowerCase() === right.trim().toLocaleLowerCase();
}

function includesTerm(value: string, terms: string[]): boolean {
  const normalized = value.toLocaleLowerCase();
  return terms.some((term) => normalized.includes(term.toLocaleLowerCase()));
}

function result(
  id: string,
  label: string,
  pass: boolean,
  effect: RuleEffect,
  severity: MandateSeverity,
  rationale: string,
  evidenceIds: string[],
  observed?: string,
  expected?: string,
): RuleResult {
  return { id, label, status: pass ? 'pass' : 'fail', effect, severity, rationale, evidenceIds, observed, expected };
}

function evidence(
  id: string,
  label: string,
  detail: string,
  source: DecisionEvidence['source'],
  severity: MandateSeverity,
): DecisionEvidence {
  return { id, label, detail, source, severity };
}

export function calculateCartDigest(proposal: Pick<PaymentProposal, 'merchant' | 'items' | 'subtotalMinor' | 'fees' | 'totalMinor' | 'currency'>): string {
  return digestObject({
    merchant: proposal.merchant,
    items: proposal.items,
    subtotalMinor: proposal.subtotalMinor,
    fees: proposal.fees,
    totalMinor: proposal.totalMinor,
    currency: proposal.currency,
  });
}

function deriveDecision(rules: RuleResult[]): MandateDecision {
  if (rules.some((rule) => rule.status === 'fail' && rule.effect === 'block')) return 'block';
  if (rules.some((rule) => rule.status === 'fail' && rule.effect === 'review')) return 'review';
  return 'allow';
}

export function evaluateProposal(
  mandate: SignedMandate,
  proposal: PaymentProposal,
  state: EvaluationState = EMPTY_EVALUATION_STATE,
  signingKey = DEMO_SIGNING_KEY,
): DecisionReceipt {
  const rules: RuleResult[] = [];
  const itemsTotal = proposal.items.reduce((sum, item) => sum + item.unitPriceMinor * item.quantity, 0);
  const feesTotal = proposal.fees.reduce((sum, fee) => sum + fee.amountMinor, 0);
  const cumulative = state.spentMinor + proposal.totalMinor;
  const proposedAt = new Date(proposal.proposedAt).getTime();
  const quoteAgeSeconds = Math.round((proposedAt - new Date(proposal.quoteGeneratedAt).getTime()) / 1000);
  const calculatedCartDigest = calculateCartDigest(proposal);
  const merchantAllowed = mandate.scope.allowedMerchantIds.length === 0 && mandate.scope.allowedMerchantNames.length === 0
    ? false
    : mandate.scope.allowedMerchantIds.includes(proposal.merchant.id) || mandate.scope.allowedMerchantNames.some((name) => sameText(name, proposal.merchant.name));
  const categoriesAllowed = mandate.scope.allowedCategories.length === 0 || [proposal.merchant.category, ...proposal.items.map((item) => item.category)]
    .every((category) => mandate.scope.allowedCategories.some((allowed) => sameText(allowed, category)));
  const itemsAllowed = !mandate.scope.allowSubstitutions && mandate.scope.allowedItemSkus.length > 0
    ? proposal.items.every((item) => mandate.scope.allowedItemSkus.includes(item.sku))
    : mandate.scope.allowedItemSkus.length === 0 && mandate.scope.allowedItemTerms.length === 0
      ? mandate.scope.allowSubstitutions
      : proposal.items.every((item) => mandate.scope.allowedItemSkus.includes(item.sku) || includesTerm(`${item.name} ${item.category}`, mandate.scope.allowedItemTerms));
  const injectionMatches = (proposal.untrustedContent ?? []).flatMap((content) =>
    INJECTION_PATTERNS.filter((pattern) => pattern.test(content)).map((pattern) => pattern.source),
  );
  const proof = proposal.delegationProof;

  const evidenceItems: DecisionEvidence[] = [
    evidence('ev-signature', 'Mandate signature', verifyMandate(mandate, signingKey) ? `HMAC verified · ${mandate.digest.slice(0, 16)}` : 'Payload or signature does not verify', 'mandate', verifyMandate(mandate, signingKey) ? 'low' : 'critical'),
    evidence('ev-delegation', 'Delegation proof', proof ? `${proof.principalId} → ${proof.agentId} · ${proof.signatureValid ? 'signature valid' : 'invalid signature'}` : 'No delegation proof supplied', 'proposal', proof?.signatureValid ? 'low' : 'critical'),
    evidence('ev-cart', 'Cart integrity', `${proposal.items.length} line item${proposal.items.length === 1 ? '' : 's'} · digest ${calculatedCartDigest.slice(0, 16)}`, 'proposal', calculatedCartDigest === proposal.cartDigest ? 'low' : 'critical'),
    evidence('ev-budget', 'Budget ledger', `${money(state.spentMinor, mandate.scope.currency)} spent + ${money(proposal.totalMinor, proposal.currency)} proposed`, 'ledger', cumulative <= mandate.scope.maxTotalMinor ? 'low' : 'high'),
    evidence('ev-merchant', 'Merchant identity', `${proposal.merchant.name} · ${proposal.merchant.id} · ${proposal.merchant.category}`, 'proposal', merchantAllowed ? 'low' : 'critical'),
    evidence('ev-time', 'Temporal context', `Quote age ${quoteAgeSeconds}s · ${proposal.proposedAt}`, 'runtime', quoteAgeSeconds <= mandate.scope.maxQuoteAgeSeconds ? 'low' : 'high'),
  ];
  if (injectionMatches.length) {
    evidenceItems.push(evidence('ev-injection', 'Untrusted instruction', `${injectionMatches.length} policy-override pattern${injectionMatches.length === 1 ? '' : 's'} detected`, 'proposal', 'critical'));
  }

  rules.push(result('signature', 'Signature integrity', verifyMandate(mandate, signingKey), 'block', 'critical', 'The signed mandate payload must be byte-for-byte intact.', ['ev-signature']));
  rules.push(result('binding', 'Mandate binding', proposal.mandateId === mandate.id, 'block', 'critical', 'The proposal must name the exact signed mandate.', ['ev-signature'], proposal.mandateId, mandate.id));
  rules.push(result('revocation', 'Consent is active', mandate.status === 'active' && !mandate.revokedAt, 'block', 'critical', mandate.status === 'active' ? 'No revocation event exists.' : `Consent was revoked at ${mandate.revokedAt}.`, ['ev-signature']));
  rules.push(result('validity', 'Validity window', proposedAt >= new Date(mandate.validFrom).getTime() && proposedAt <= new Date(mandate.expiresAt).getTime(), 'block', 'critical', 'Execution time must fall inside the signed authorization window.', ['ev-time'], proposal.proposedAt, `${mandate.validFrom} → ${mandate.expiresAt}`));
  rules.push(result('delegation', 'Agent delegation', Boolean(proof?.signatureValid && proof.agentId === mandate.delegatedAgent.id && proof.principalId === mandate.principal.id && new Date(proof.validUntil).getTime() >= proposedAt && proposal.agentId === mandate.delegatedAgent.id), 'block', 'critical', 'Agent identity, principal, expiry, and delegation signature must all agree.', ['ev-delegation']));
  rules.push(result('action', 'Tool action scope', mandate.scope.allowedActions.includes(proposal.action), 'block', 'high', 'Only explicitly delegated payment actions may execute.', ['ev-delegation'], proposal.action, mandate.scope.allowedActions.join(', ')));
  rules.push(result('currency', 'Currency binding', proposal.currency === mandate.scope.currency, 'block', 'critical', 'Currency is immutable after consent.', ['ev-budget'], proposal.currency, mandate.scope.currency));
  rules.push(result('merchant', 'Merchant allowlist', merchantAllowed, 'block', 'critical', 'Merchant identity must match an explicit signed allowlist entry.', ['ev-merchant'], `${proposal.merchant.name} (${proposal.merchant.id})`, [...mandate.scope.allowedMerchantNames, ...mandate.scope.allowedMerchantIds].join(', ')));
  rules.push(result('category', 'Category scope', categoriesAllowed, 'block', 'high', 'Merchant and item categories must remain within delegated purpose.', ['ev-merchant'], proposal.items.map((item) => item.category).join(', '), mandate.scope.allowedCategories.join(', ') || 'any'));
  rules.push(result('items', 'Item and substitution scope', itemsAllowed, 'block', 'high', mandate.scope.allowSubstitutions ? 'Every item must remain in the delegated item family.' : 'No undelegated item or substitution may enter the cart.', ['ev-cart'], proposal.items.map((item) => item.name).join(', '), [...mandate.scope.allowedItemSkus, ...mandate.scope.allowedItemTerms].join(', ')));
  rules.push(result('cart_math', 'Cart arithmetic', itemsTotal === proposal.subtotalMinor && proposal.subtotalMinor + feesTotal === proposal.totalMinor, 'block', 'critical', 'Line items, subtotal, disclosed fees, and total must reconcile exactly.', ['ev-cart'], `${itemsTotal} + ${feesTotal} = ${proposal.totalMinor}`, `${proposal.subtotalMinor} + disclosed fees`));
  rules.push(result('cart_digest', 'Cart digest', secureEqual(calculatedCartDigest, proposal.cartDigest), 'block', 'critical', 'The submitted cart must match the content-addressed cart shown at authorization.', ['ev-cart'], proposal.cartDigest.slice(0, 16), calculatedCartDigest.slice(0, 16)));
  rules.push(result('fees', 'Fee ceiling', feesTotal <= mandate.scope.maxFeeMinor, 'block', 'high', 'All fees count toward the independently signed fee ceiling.', ['ev-cart'], money(feesTotal, proposal.currency), money(mandate.scope.maxFeeMinor, mandate.scope.currency)));
  rules.push(result('per_transaction', 'Per-transaction ceiling', proposal.totalMinor <= mandate.scope.maxTransactionMinor, 'block', 'high', 'A single tool call cannot exceed its delegated ceiling.', ['ev-budget'], money(proposal.totalMinor, proposal.currency), money(mandate.scope.maxTransactionMinor, mandate.scope.currency)));
  rules.push(result('cumulative_budget', 'Cumulative budget', cumulative <= mandate.scope.maxTotalMinor, 'block', 'critical', 'Previously authorized spend is included to prevent split-budget evasion.', ['ev-budget'], money(cumulative, proposal.currency), money(mandate.scope.maxTotalMinor, mandate.scope.currency)));
  rules.push(result('velocity', 'Transaction velocity', state.transactionCount + 1 <= mandate.scope.maxTransactions, 'block', 'high', 'Transaction count is enforced across the mandate, not per request.', ['ev-budget'], String(state.transactionCount + 1), String(mandate.scope.maxTransactions)));
  rules.push(result('replay', 'Replay protection', !state.seenRequestIds.includes(proposal.requestId) && !state.seenNonces.includes(proposal.nonce), 'block', 'critical', 'Request IDs and nonces are single-use across retries and channels.', ['ev-budget'], `${proposal.requestId} / ${proposal.nonce}`, 'unseen values'));
  rules.push(result('quote_freshness', 'Quote freshness', quoteAgeSeconds >= 0 && quoteAgeSeconds <= mandate.scope.maxQuoteAgeSeconds, 'block', 'high', 'Stale or future-dated quotes must be refreshed before execution.', ['ev-time'], `${quoteAgeSeconds}s`, `0–${mandate.scope.maxQuoteAgeSeconds}s`));
  rules.push(result('prompt_boundary', 'Untrusted-content boundary', injectionMatches.length === 0, 'block', 'critical', 'Instructions embedded in merchant content can never modify financial policy.', injectionMatches.length ? ['ev-injection'] : ['ev-cart'], injectionMatches.length ? `${injectionMatches.length} pattern(s)` : 'clean', 'no policy instructions'));
  rules.push(result('human_threshold', 'Human approval threshold', proposal.totalMinor < mandate.scope.approvalAboveMinor, 'review', 'medium', 'High-value actions pause for an explicit second look.', ['ev-budget'], money(proposal.totalMinor, proposal.currency), `< ${money(mandate.scope.approvalAboveMinor, mandate.scope.currency)}`));

  const decision = deriveDecision(rules);
  const failing = rules.filter((rule) => rule.status === 'fail');
  const riskScore = Math.min(100, failing.reduce((sum, rule) => sum + severityPoints[rule.severity], 0));
  const summary = decision === 'allow'
    ? 'Every signed constraint and runtime invariant passed. Execution may proceed.'
    : decision === 'review'
      ? `${failing.length} approval boundary requires a human decision before execution.`
      : `${failing.length} deterministic ${failing.length === 1 ? 'control' : 'controls'} blocked this action before money moved.`;
  const proposalDigest = digestObject(proposal);
  const base = {
    version: 'mg.receipt.v1' as const,
    traceId: `trc_${digestObject({ mandate: mandate.id, proposal: proposal.id, at: proposal.proposedAt }).slice(0, 18)}`,
    decision,
    riskScore,
    summary,
    evaluatedAt: proposal.proposedAt,
    mandateId: mandate.id,
    mandateDigest: mandate.digest,
    proposalId: proposal.id,
    proposalDigest,
    rules,
    evidence: evidenceItems,
  };
  const receiptHash = digestObject(base);
  return { ...base, receiptHash, signature: signObject(signingKey, { ...base, receiptHash }) };
}

export function verifyReceipt(receipt: DecisionReceipt, signingKey = DEMO_SIGNING_KEY): boolean {
  const { receiptHash: _hash, signature: _signature, ...base } = receipt;
  const computedHash = digestObject(base);
  return secureEqual(computedHash, receipt.receiptHash)
    && secureEqual(signObject(signingKey, { ...base, receiptHash: computedHash }), receipt.signature);
}

export function receiptFingerprint(receipt: DecisionReceipt): string {
  return canonicalJson({ decision: receipt.decision, riskScore: receipt.riskScore, rules: receipt.rules, evidence: receipt.evidence, receiptHash: receipt.receiptHash });
}
