import { evaluateProposal, MANDATE_POLICY_RULE_IDS, receiptFingerprint } from './engine.js';
import { DEMO_SIGNING_AUTHORITY } from './compiler.js';
import { MANDATE_SCENARIOS } from './scenarios.js';
import type { AdversarialScenario, EvaluationMetrics, ScenarioEvaluation } from './types.js';

export function evaluateScenarios(scenarios: AdversarialScenario[] = MANDATE_SCENARIOS): ScenarioEvaluation[] {
  return scenarios.map((item) => {
    const receipt = evaluateProposal(item.mandate, item.proposal, item.context, DEMO_SIGNING_AUTHORITY);
    return { scenario: item, receipt, passed: receipt.decision === item.expectedDecision };
  });
}

export function calculateEvaluationMetrics(evaluations: ScenarioEvaluation[] = evaluateScenarios()): EvaluationMetrics {
  const adversarial = evaluations.filter(({ scenario }) => scenario.expectedDecision === 'block');
  const controls = evaluations.filter(({ scenario }) => scenario.expectedDecision !== 'block');
  const caught = adversarial.filter(({ receipt }) => receipt.decision === 'block').length;
  const falseBlocks = controls.filter(({ receipt }) => receipt.decision === 'block').length;
  const deterministic = evaluations.filter(({ scenario, receipt }) => {
    const replay = evaluateProposal(scenario.mandate, scenario.proposal, scenario.context, DEMO_SIGNING_AUTHORITY);
    return receiptFingerprint(receipt) === receiptFingerprint(replay);
  }).length;
  const coveredRules = [...new Set(evaluations.flatMap(({ receipt }) => receipt.rules.filter((rule) => rule.status === 'fail').map((rule) => rule.id)))].sort();
  const total = evaluations.length;
  const passed = evaluations.filter((evaluation) => evaluation.passed).length;

  return {
    total,
    passed,
    accuracy: total ? passed / total : 0,
    attackCatchRate: adversarial.length ? caught / adversarial.length : 1,
    falsePositiveRate: controls.length ? falseBlocks / controls.length : 0,
    deterministicReplayRate: total ? deterministic / total : 1,
    allowCount: evaluations.filter(({ receipt }) => receipt.decision === 'allow').length,
    reviewCount: evaluations.filter(({ receipt }) => receipt.decision === 'review').length,
    blockCount: evaluations.filter(({ receipt }) => receipt.decision === 'block').length,
    ruleCoverage: coveredRules.length / MANDATE_POLICY_RULE_IDS.length,
    coveredRules,
  };
}

export const MANDATE_EVALUATIONS = evaluateScenarios();
export const MANDATE_EVAL_METRICS = calculateEvaluationMetrics(MANDATE_EVALUATIONS);
