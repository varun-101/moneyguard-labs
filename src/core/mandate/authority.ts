import type {
  DelegationProof,
  EvaluationState,
  MandateStateAuthority,
  PaymentProposal,
  SignedMandate,
  SigningAuthority,
  StateReservation,
  TrustedEvaluationContext,
  TrustedRuntimeClock,
} from './types.js';

export function fixedTrustedClock(evaluatedAt: string, authorityId = 'demo-fixed-clock'): TrustedRuntimeClock {
  if (!Number.isFinite(Date.parse(evaluatedAt))) throw new Error('Trusted clock requires a valid timestamp');
  return Object.freeze({ authorityId, now: () => evaluatedAt });
}

function emptyState(): EvaluationState {
  return { version: 0, spentMinor: 0, transactionCount: 0, seenRequestIds: [], seenNonces: [], activity: [] };
}

function cloneState(state: EvaluationState): EvaluationState {
  return {
    ...state,
    seenRequestIds: [...state.seenRequestIds],
    seenNonces: [...state.seenNonces],
    activity: state.activity.map((item) => ({ ...item })),
  };
}

/** In-memory reference authority. Production adapters must provide transactional durable storage. */
export class InMemoryMandateStateAuthority implements MandateStateAuthority {
  readonly authorityId: string;
  private readonly states = new Map<string, EvaluationState>();
  private readonly revocations = new Set<string>();

  constructor(authorityId = 'demo-memory-state', initial: Record<string, EvaluationState> = {}) {
    this.authorityId = authorityId;
    Object.entries(initial).forEach(([id, state]) => this.states.set(id, cloneState(state)));
  }

  read(mandateId: string): EvaluationState {
    return cloneState(this.states.get(mandateId) ?? emptyState());
  }

  isRevoked(mandateId: string, revocationNonce: string): boolean {
    return this.revocations.has(`${mandateId}:${revocationNonce}`);
  }

  revoke(mandateId: string, revocationNonce: string, _revokedAt: string): void {
    if (!Number.isFinite(Date.parse(_revokedAt))) throw new Error('Revocation time must be a valid timestamp');
    this.revocations.add(`${mandateId}:${revocationNonce}`);
  }

  reserve(mandateId: string, expectedVersion: number, proposal: PaymentProposal): StateReservation {
    const current = this.states.get(mandateId) ?? emptyState();
    if (current.version !== expectedVersion) return { reserved: false, reason: 'version-conflict', state: cloneState(current) };
    if (current.seenRequestIds.includes(proposal.requestId) || current.seenNonces.includes(proposal.nonce)) {
      return { reserved: false, reason: 'replay', state: cloneState(current) };
    }
    const next: EvaluationState = {
      version: current.version + 1,
      spentMinor: current.spentMinor + proposal.totalMinor,
      transactionCount: current.transactionCount + 1,
      seenRequestIds: [...current.seenRequestIds, proposal.requestId],
      seenNonces: [...current.seenNonces, proposal.nonce],
      activity: [...current.activity, {
        proposalId: proposal.id,
        requestId: proposal.requestId,
        nonce: proposal.nonce,
        merchantId: proposal.merchant.id,
        amountMinor: proposal.totalMinor,
        occurredAt: proposal.proposedAt,
      }],
    };
    this.states.set(mandateId, next);
    return { reserved: true, reason: 'reserved', state: cloneState(next) };
  }
}

export function trustedContext(
  mandate: SignedMandate,
  clock: TrustedRuntimeClock,
  stateAuthority: MandateStateAuthority,
): TrustedEvaluationContext {
  const evaluatedAt = clock.now();
  if (!Number.isFinite(Date.parse(evaluatedAt))) throw new Error('Trusted clock returned an invalid timestamp');
  return Object.freeze({
    evaluatedAt,
    clockAuthorityId: clock.authorityId,
    stateAuthorityId: stateAuthority.authorityId,
    state: stateAuthority.read(mandate.id),
    revoked: stateAuthority.isRevoked(mandate.id, mandate.revocationNonce),
  });
}

function delegationBody(proof: Omit<DelegationProof, 'signature'>) {
  return { ...proof };
}

export function createDelegationProof(
  input: Omit<DelegationProof, 'signature' | 'signerKeyId'>,
  authority: SigningAuthority,
): DelegationProof {
  const unsigned = { ...input, signerKeyId: authority.keyId };
  return { ...unsigned, signature: authority.sign(delegationBody(unsigned)) };
}

export function verifyDelegationProof(proof: DelegationProof | undefined, authority: SigningAuthority): boolean {
  if (!proof || proof.signerKeyId !== authority.keyId) return false;
  const { signature, ...unsigned } = proof;
  return authority.verify(delegationBody(unsigned), signature);
}
