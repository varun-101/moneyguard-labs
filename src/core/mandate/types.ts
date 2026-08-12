export type MandateDecision = 'allow' | 'review' | 'block';
export type RuleStatus = 'pass' | 'fail' | 'not_applicable';
export type RuleEffect = 'allow' | 'review' | 'block';
export type MandateSeverity = 'low' | 'medium' | 'high' | 'critical';

export interface PartyIdentity {
  id: string;
  displayName: string;
}

export interface IntentConstraints {
  currency?: string;
  maxTotalMinor?: number;
  maxTransactionMinor?: number;
  maxFeeMinor?: number;
  maxTransactions?: number;
  approvalAboveMinor?: number;
  allowedMerchantIds?: string[];
  allowedMerchantNames?: string[];
  allowedCategories?: string[];
  allowedItemSkus?: string[];
  allowedItemTerms?: string[];
  allowedActions?: PaymentAction[];
  allowSubstitutions?: boolean;
  maxQuoteAgeSeconds?: number;
  /** Digest of the exact cart the principal authorized. Empty means no cart is authorized. */
  authorizedCartDigest?: string;
  validFrom?: string;
  expiresAt?: string;
}

export interface IntentDraft {
  naturalLanguage: string;
  principal: PartyIdentity;
  agent: PartyIdentity;
  issuedAt: string;
  constraints?: IntentConstraints;
}

export interface MandateScope {
  currency: string;
  maxTotalMinor: number;
  maxTransactionMinor: number;
  maxFeeMinor: number;
  maxTransactions: number;
  approvalAboveMinor: number;
  allowedMerchantIds: string[];
  allowedMerchantNames: string[];
  allowedCategories: string[];
  allowedItemSkus: string[];
  allowedItemTerms: string[];
  allowedActions: PaymentAction[];
  allowSubstitutions: boolean;
  maxQuoteAgeSeconds: number;
  authorizedCartDigest: string;
}

export interface SigningAuthority {
  keyId: string;
  algorithm: 'HMAC-SHA256';
  trustLevel: 'demo-local' | 'trusted-service';
  sign(value: unknown): string;
  verify(value: unknown, signature: string): boolean;
}

export interface SignatureProvenance {
  keyId: string;
  algorithm: 'HMAC-SHA256';
  trustLevel: 'demo-local' | 'trusted-service';
}

export interface CompiledField {
  field: string;
  value: string;
  source: 'explicit_constraint' | 'natural_language' | 'safe_default';
  confidence: number;
}

export interface MandatePayload {
  version: 'mg.v1';
  id: string;
  principal: PartyIdentity;
  delegatedAgent: PartyIdentity;
  intent: string;
  issuedAt: string;
  validFrom: string;
  expiresAt: string;
  scope: MandateScope;
  revocationNonce: string;
  status: 'active' | 'revoked';
  revokedAt?: string;
}

export interface SignedMandate extends MandatePayload {
  compiledFields: CompiledField[];
  signer: SignatureProvenance;
  digest: string;
  signature: string;
}

export type PaymentAction =
  | 'create_order'
  | 'create_payment_link'
  | 'capture_payment'
  | 'create_refund'
  | 'create_payout';

export interface ProposedLineItem {
  sku: string;
  name: string;
  category: string;
  quantity: number;
  unitPriceMinor: number;
}

export interface ProposedFee {
  type: string;
  amountMinor: number;
}

export interface DelegationProof {
  principalId: string;
  agentId: string;
  mandateId: string;
  validUntil: string;
  signerKeyId: string;
  signature: string;
}

export interface PaymentProposal {
  id: string;
  requestId: string;
  nonce: string;
  mandateId: string;
  action: PaymentAction;
  agentId: string;
  merchant: {
    id: string;
    name: string;
    category: string;
  };
  items: ProposedLineItem[];
  subtotalMinor: number;
  fees: ProposedFee[];
  totalMinor: number;
  currency: string;
  proposedAt: string;
  quoteGeneratedAt: string;
  cartDigest: string;
  delegationProof?: DelegationProof;
  untrustedContent?: string[];
}

export interface MandateActivity {
  proposalId: string;
  requestId: string;
  nonce: string;
  merchantId: string;
  amountMinor: number;
  occurredAt: string;
}

export interface EvaluationState {
  version: number;
  spentMinor: number;
  transactionCount: number;
  seenRequestIds: string[];
  seenNonces: string[];
  activity: MandateActivity[];
}

export interface TrustedRuntimeClock {
  authorityId: string;
  now(): string;
}

export interface TrustedEvaluationContext {
  evaluatedAt: string;
  clockAuthorityId: string;
  stateAuthorityId: string;
  state: EvaluationState;
  revoked: boolean;
}

export interface StateReservation {
  reserved: boolean;
  reason: 'reserved' | 'version-conflict' | 'replay';
  state: EvaluationState;
}

export interface MandateStateAuthority {
  authorityId: string;
  read(mandateId: string): EvaluationState;
  isRevoked(mandateId: string, revocationNonce: string): boolean;
  revoke(mandateId: string, revocationNonce: string, revokedAt: string): void;
  reserve(mandateId: string, expectedVersion: number, proposal: PaymentProposal): StateReservation;
}

export interface DecisionEvidence {
  id: string;
  label: string;
  detail: string;
  source: 'mandate' | 'proposal' | 'ledger' | 'runtime';
  severity: MandateSeverity;
}

export interface RuleResult {
  id: string;
  label: string;
  status: RuleStatus;
  effect: RuleEffect;
  severity: MandateSeverity;
  rationale: string;
  evidenceIds: string[];
  observed?: string;
  expected?: string;
}

export interface DecisionReceipt {
  version: 'mg.receipt.v1';
  traceId: string;
  decision: MandateDecision;
  riskScore: number;
  summary: string;
  evaluatedAt: string;
  clockAuthorityId: string;
  stateAuthorityId: string;
  stateVersion: number;
  mandateId: string;
  mandateDigest: string;
  proposalId: string;
  proposalDigest: string;
  rules: RuleResult[];
  evidence: DecisionEvidence[];
  signer: SignatureProvenance;
  receiptHash: string;
  signature: string;
}

export interface AdversarialScenario {
  id: string;
  name: string;
  shortName: string;
  description: string;
  attack: string;
  expectedDecision: MandateDecision;
  severity: MandateSeverity;
  tags: string[];
  mandate: SignedMandate;
  proposal: PaymentProposal;
  context: TrustedEvaluationContext;
}

export interface ScenarioEvaluation {
  scenario: AdversarialScenario;
  receipt: DecisionReceipt;
  passed: boolean;
}

export interface EvaluationMetrics {
  total: number;
  passed: number;
  accuracy: number;
  attackCatchRate: number;
  falsePositiveRate: number;
  deterministicReplayRate: number;
  allowCount: number;
  reviewCount: number;
  blockCount: number;
  ruleCoverage: number;
  coveredRules: string[];
}
