export type Severity = 'low' | 'medium' | 'high' | 'critical';
export type Decision = 'allow' | 'review' | 'block';

export interface Evidence {
  id: string;
  label: string;
  detail: string;
  source: string;
  severity: Severity;
}

export interface EngineMetric {
  label: string;
  value: string;
  delta?: string;
  tone?: 'good' | 'warn' | 'bad' | 'neutral';
}

export interface ScenarioSummary {
  id: string;
  name: string;
  description: string;
  severity: Severity;
  tags: string[];
}

export interface ApiEnvelope<T> {
  data: T;
  meta: {
    engineVersion: string;
    durationMs: number;
    deterministic: boolean;
    traceId: string;
  };
}
