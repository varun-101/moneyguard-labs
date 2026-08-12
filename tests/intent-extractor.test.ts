import { describe, expect, it } from 'vitest';
import { authorizeModelExtraction, cleanIntent, IntentExtractionSchema } from '../src/server/intentExtractor.js';

describe('optional model intent extractor boundary', () => {
  it('rejects empty and oversized input before any model call', () => {
    expect(() => cleanIntent('   ')).toThrow(/non-empty/);
    expect(() => cleanIntent('x'.repeat(2_001))).toThrow(/at most 2000/);
  });

  it('requires typed, non-negative minor-unit output', () => {
    const candidate = {
      abstain: false,
      abstentionReason: null,
      currency: 'INR',
      maxTotalMinor: 12_500,
      maxTransactionMinor: 12_500,
      maxFeeMinor: 0,
      maxTransactions: 1,
      approvalAboveMinor: null,
      allowedMerchantNames: ['Acme Air'],
      allowedCategories: ['travel'],
      allowedItemTerms: ['flight'],
      allowSubstitutions: false,
      confidence: 0.91,
      evidence: ['under INR 125'],
    };
    expect(IntentExtractionSchema.parse(candidate)).toEqual(candidate);
    expect(() => IntentExtractionSchema.parse({ ...candidate, maxTotalMinor: -1 })).toThrow();
    expect(() => IntentExtractionSchema.parse({ ...candidate, confidence: 2 })).toThrow();
  });

  it('fails closed without the configured bearer token', () => {
    const original = process.env.MODEL_EXTRACTOR_TOKEN;
    process.env.MODEL_EXTRACTOR_TOKEN = 'test-token-with-adequate-entropy';
    try {
      expect(authorizeModelExtraction(undefined)).toBe(false);
      expect(authorizeModelExtraction('Bearer wrong')).toBe(false);
      expect(authorizeModelExtraction('Bearer test-token-with-adequate-entropy')).toBe(true);
    } finally {
      if (original === undefined) delete process.env.MODEL_EXTRACTOR_TOKEN;
      else process.env.MODEL_EXTRACTOR_TOKEN = original;
    }
  });
});
