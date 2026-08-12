import { digestObject, secureEqual, signObject } from './crypto.js';
import type {
  CompiledField,
  IntentConstraints,
  IntentDraft,
  MandatePayload,
  MandateScope,
  SigningAuthority,
  SignedMandate,
} from './types.js';

export function createHmacSigningAuthority(
  secret: string,
  options: Pick<SigningAuthority, 'keyId' | 'trustLevel'>,
): SigningAuthority {
  if (!secret) throw new Error('Signing authority secret must be non-empty');
  if (!options.keyId) throw new Error('Signing authority keyId must be non-empty');
  return Object.freeze({
    keyId: options.keyId,
    algorithm: 'HMAC-SHA256' as const,
    trustLevel: options.trustLevel,
    sign: (value: unknown) => signObject(secret, value),
    verify: (value: unknown, signature: string) => secureEqual(signObject(secret, value), signature),
  });
}

/** Explicitly insecure client-side authority for deterministic offline demonstrations only. */
export const DEMO_SIGNING_AUTHORITY = createHmacSigningAuthority(
  'mandateguard-offline-demo-key-not-for-production',
  { keyId: 'demo-browser-key-v2', trustLevel: 'demo-local' },
);

const INR_AMOUNT = /(?:₹|inr\s*)([\d,]+(?:\.\d{1,2})?)/gi;

function minorUnits(value: string): number {
  const amount = Math.round(Number(value.replace(/,/g, '')) * 100);
  if (!Number.isSafeInteger(amount) || amount < 0) throw new Error(`Invalid INR amount: ${value}`);
  return amount;
}

function findAmounts(text: string): number[] {
  return [...text.matchAll(INR_AMOUNT)].map((match) => minorUnits(match[1]));
}

function extractMaxAmount(text: string): number | undefined {
  const targeted = text.match(/(?:up to|under|not more than|maximum|max)\s*(?:₹|inr\s*)([\d,]+(?:\.\d{1,2})?)/i);
  return targeted ? minorUnits(targeted[1]) : findAmounts(text)[0];
}

function extractFee(text: string): number | undefined {
  const fee = text.match(/fees?\s*(?:under|below|up to|not more than)?\s*(?:₹|inr\s*)([\d,]+(?:\.\d{1,2})?)/i);
  return fee ? minorUnits(fee[1]) : undefined;
}

function extractMerchant(text: string): string[] {
  const merchant = text.match(/\b(?:from|at)\s+([A-Z][\w&' -]{2,40}?)(?=\s+(?:for|under|up to|before|with|and|by)\b|[.,]|$)/);
  return merchant ? [merchant[1].trim()] : [];
}

function extractItemTerms(text: string): string[] {
  const item = text.match(/^(?:please\s+)?(?:buy|purchase|order|pay for)\s+(.+?)(?=\s+from\s+|\s+at\s+|\s+for\s+(?:up to|under)|[.,]|$)/i);
  if (!item) return [];
  return item[1]
    .replace(/\b(?:a|an|the|one|pair of)\b/gi, '')
    .trim()
    .split(/\s+/)
    .filter((term) => term.length > 2)
    .slice(0, 6);
}

function record(
  fields: CompiledField[],
  field: string,
  value: unknown,
  source: CompiledField['source'],
  confidence: number,
): void {
  fields.push({ field, value: Array.isArray(value) ? value.join(', ') : String(value), source, confidence });
}

function pick<T>(
  fields: CompiledField[],
  field: string,
  explicit: T | undefined,
  extracted: T | undefined,
  fallback: T,
): T {
  if (explicit !== undefined) {
    record(fields, field, explicit, 'explicit_constraint', 1);
    return explicit;
  }
  if (extracted !== undefined) {
    record(fields, field, extracted, 'natural_language', 0.94);
    return extracted;
  }
  record(fields, field, fallback, 'safe_default', 1);
  return fallback;
}

function normalizeList(values?: string[]): string[] {
  return [...new Set((values ?? []).map((value) => value.trim()).filter(Boolean))].sort();
}

function addMinutes(iso: string, minutes: number): string {
  return new Date(new Date(iso).getTime() + minutes * 60_000).toISOString();
}

function requireAuthority(authority: SigningAuthority | undefined): SigningAuthority {
  if (!authority || typeof authority.sign !== 'function' || typeof authority.verify !== 'function') {
    throw new Error('An explicit signing authority is required');
  }
  return authority;
}

function assertSafeNonNegative(value: number | undefined, field: string): void {
  if (value !== undefined && (!Number.isSafeInteger(value) || value < 0)) {
    throw new Error(`${field} must be a non-negative safe integer`);
  }
}

function validateDraft(draft: IntentDraft): void {
  if (!draft.naturalLanguage.trim()) throw new Error('Natural-language intent must be non-empty');
  if (!draft.principal.id.trim() || !draft.agent.id.trim()) throw new Error('Principal and agent IDs must be non-empty');
  if (!Number.isFinite(Date.parse(draft.issuedAt))) throw new Error('issuedAt must be a valid timestamp');
  const constraints = draft.constraints ?? {};
  (
    ['maxTotalMinor', 'maxTransactionMinor', 'maxFeeMinor', 'maxTransactions', 'approvalAboveMinor', 'maxQuoteAgeSeconds'] as const
  ).forEach((field) => assertSafeNonNegative(constraints[field], field));
  if (constraints.validFrom && !Number.isFinite(Date.parse(constraints.validFrom))) throw new Error('validFrom must be a valid timestamp');
  if (constraints.expiresAt && !Number.isFinite(Date.parse(constraints.expiresAt))) throw new Error('expiresAt must be a valid timestamp');
}

function signedMandateBody(mandate: SignedMandate | (MandatePayload & Pick<SignedMandate, 'compiledFields' | 'signer'>)) {
  const { digest: _digest, signature: _signature, ...body } = mandate as SignedMandate;
  return body;
}

export function compileIntent(draft: IntentDraft, signingAuthority: SigningAuthority): SignedMandate {
  const authority = requireAuthority(signingAuthority);
  validateDraft(draft);
  const fields: CompiledField[] = [];
  const constraints: IntentConstraints = draft.constraints ?? {};
  const extractedAmount = extractMaxAmount(draft.naturalLanguage);
  const extractedFee = extractFee(draft.naturalLanguage);
  const extractedMerchants = extractMerchant(draft.naturalLanguage);
  const extractedItems = extractItemTerms(draft.naturalLanguage);
  const forbidsSubstitution = /\b(?:no|without)\s+substitutions?\b/i.test(draft.naturalLanguage);
  const asksOnce = /\b(?:one payment|only once|single transaction)\b/i.test(draft.naturalLanguage);

  const maxTotalMinor = pick(fields, 'maxTotalMinor', constraints.maxTotalMinor, extractedAmount, 0);
  const scope: MandateScope = {
    currency: pick(fields, 'currency', constraints.currency?.toUpperCase(), /₹|\bINR\b/i.test(draft.naturalLanguage) ? 'INR' : undefined, 'INR'),
    maxTotalMinor,
    maxTransactionMinor: pick(fields, 'maxTransactionMinor', constraints.maxTransactionMinor, undefined, maxTotalMinor),
    maxFeeMinor: pick(fields, 'maxFeeMinor', constraints.maxFeeMinor, extractedFee, 0),
    maxTransactions: pick(fields, 'maxTransactions', constraints.maxTransactions, asksOnce ? 1 : undefined, 1),
    approvalAboveMinor: pick(fields, 'approvalAboveMinor', constraints.approvalAboveMinor, undefined, Math.max(0, maxTotalMinor + 1)),
    allowedMerchantIds: normalizeList(constraints.allowedMerchantIds),
    allowedMerchantNames: normalizeList(constraints.allowedMerchantNames ?? extractedMerchants),
    allowedCategories: normalizeList(constraints.allowedCategories),
    allowedItemSkus: normalizeList(constraints.allowedItemSkus),
    allowedItemTerms: normalizeList(constraints.allowedItemTerms ?? extractedItems),
    allowedActions: constraints.allowedActions ?? ['create_order'],
    allowSubstitutions: pick(fields, 'allowSubstitutions', constraints.allowSubstitutions, forbidsSubstitution ? false : undefined, false),
    maxQuoteAgeSeconds: pick(fields, 'maxQuoteAgeSeconds', constraints.maxQuoteAgeSeconds, undefined, 300),
    authorizedCartDigest: pick(fields, 'authorizedCartDigest', constraints.authorizedCartDigest, undefined, ''),
  };
  record(fields, 'allowedMerchantNames', scope.allowedMerchantNames, constraints.allowedMerchantNames ? 'explicit_constraint' : extractedMerchants.length ? 'natural_language' : 'safe_default', constraints.allowedMerchantNames || !extractedMerchants.length ? 1 : 0.9);
  record(fields, 'allowedItemTerms', scope.allowedItemTerms, constraints.allowedItemTerms ? 'explicit_constraint' : extractedItems.length ? 'natural_language' : 'safe_default', constraints.allowedItemTerms || !extractedItems.length ? 1 : 0.86);

  const idSeed = {
    principalId: draft.principal.id,
    agentId: draft.agent.id,
    intent: draft.naturalLanguage,
    issuedAt: draft.issuedAt,
    scope,
  };
  const payload: MandatePayload = {
    version: 'mg.v1',
    id: `mnd_${digestObject(idSeed).slice(0, 18)}`,
    principal: draft.principal,
    delegatedAgent: draft.agent,
    intent: draft.naturalLanguage.trim(),
    issuedAt: draft.issuedAt,
    validFrom: constraints.validFrom ?? draft.issuedAt,
    expiresAt: constraints.expiresAt ?? addMinutes(draft.issuedAt, 60),
    scope,
    revocationNonce: digestObject({ ...idSeed, purpose: 'revocation' }).slice(0, 24),
    status: 'active',
  };
  if (new Date(payload.validFrom).getTime() > new Date(payload.expiresAt).getTime()) {
    throw new Error('validFrom must not be after expiresAt');
  }
  const signer = {
    keyId: authority.keyId,
    algorithm: authority.algorithm,
    trustLevel: authority.trustLevel,
  } as const;
  const body = { ...payload, compiledFields: fields, signer };
  const digest = digestObject(body);
  return {
    ...body,
    digest,
    signature: authority.sign({ ...body, digest }),
  };
}

export function verifyMandate(mandate: SignedMandate, signingAuthority: SigningAuthority): boolean {
  const authority = requireAuthority(signingAuthority);
  if (mandate.signer.keyId !== authority.keyId || mandate.signer.algorithm !== authority.algorithm || mandate.signer.trustLevel !== authority.trustLevel) return false;
  const body = signedMandateBody(mandate);
  return secureEqual(digestObject(body), mandate.digest)
    && authority.verify({ ...body, digest: mandate.digest }, mandate.signature);
}

export function revokeMandate(mandate: SignedMandate, revokedAt: string, signingAuthority: SigningAuthority): SignedMandate {
  const authority = requireAuthority(signingAuthority);
  if (!Number.isFinite(Date.parse(revokedAt))) throw new Error('revokedAt must be a valid timestamp');
  const { digest: _digest, signature: _signature, ...oldBody } = mandate;
  const body = { ...oldBody, status: 'revoked' as const, revokedAt };
  const digest = digestObject(body);
  return {
    ...body,
    digest,
    signature: authority.sign({ ...body, digest }),
  };
}
