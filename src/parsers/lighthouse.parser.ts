export type LighthouseThresholdMetric =
  | 'performanceScore'
  | 'lcpMs'
  | 'fcpMs'
  | 'tbtMs'
  | 'inpMs'
  | 'ttfbMs'
  | 'cls';

export type LighthouseThresholdLimits = Partial<Record<LighthouseThresholdMetric, number>>;

export type LighthouseThresholdsConfig = LighthouseThresholdLimits & {
  mobile?: LighthouseThresholdLimits;
  desktop?: LighthouseThresholdLimits;
};

export interface LighthouseThresholdResult {
  metric: LighthouseThresholdMetric;
  actual: number;
  limit: number;
  passed: boolean;
  severity: 'passed' | 'warning' | 'failed';
}

export interface LighthouseResponsiveness {
  metric: 'INP' | 'TBT';
  valueMs: number | null;
}

export interface LighthouseMetrics {
  lcpMs: number | null;
  fcpMs: number | null;
  cls: number | null;
  ttfbMs: number | null;
  responsiveness: LighthouseResponsiveness;
}

export interface LighthouseRuntimeError {
  code: string;
  message: string;
}

export interface LighthouseRun {
  url: string;
  formFactor: 'mobile' | 'desktop' | 'unknown';
  fetchTime: string | null;
  performanceScore: number | null;
  metrics: LighthouseMetrics;
  runtimeError: LighthouseRuntimeError | null;
  thresholdResults: LighthouseThresholdResult[];
  status: 'passed' | 'failed' | 'flaky' | 'skipped';
}

export interface LighthouseSummary {
  totalRuns: number;
  passedRuns: number;
  failedRuns: number;
  avgPerformanceScore: number | null;
  worstPerformanceScore: number | null;
  avgLcpMs: number | null;
  avgCls: number | null;
  avgTbtMs: number | null;
}

export interface LighthouseReport {
  type: 'lighthouse';
  runs: LighthouseRun[];
  summary: LighthouseSummary;
  hasRuntimeErrors: boolean;
  warnings: string[];
}

const THRESHOLD_METRIC_KEYS: ReadonlyArray<LighthouseThresholdMetric> = [
  'performanceScore',
  'lcpMs',
  'fcpMs',
  'cls',
  'tbtMs',
  'inpMs',
  'ttfbMs',
];

interface DefaultGateSpec {
  goodLimit: number;
  poorLimit: number;
  higherIsBetter: boolean;
}

const DEFAULT_GOOGLE_GATES: Readonly<Record<LighthouseThresholdMetric, DefaultGateSpec>> = {
  performanceScore: { goodLimit: 90, poorLimit: 50, higherIsBetter: true },
  lcpMs: { goodLimit: 2500, poorLimit: 4000, higherIsBetter: false },
  fcpMs: { goodLimit: 1800, poorLimit: 3000, higherIsBetter: false },
  cls: { goodLimit: 0.1, poorLimit: 0.25, higherIsBetter: false },
  tbtMs: { goodLimit: 200, poorLimit: 600, higherIsBetter: false },
  inpMs: { goodLimit: 200, poorLimit: 500, higherIsBetter: false },
  ttfbMs: { goodLimit: 800, poorLimit: 1800, higherIsBetter: false },
};

function isPlainObject(val: unknown): val is Record<string, unknown> {
  return val !== null && typeof val === 'object' && !Array.isArray(val);
}

function nonEmptyString(val: unknown): string | null {
  if (typeof val === 'string' && val.trim().length > 0) {
    return val.trim();
  }
  return null;
}

function toValidNumber(val: unknown): number | null {
  if (typeof val === 'number' && !Number.isNaN(val) && Number.isFinite(val)) {
    return val;
  }
  return null;
}

function round2(val: unknown): number | null {
  const n = toValidNumber(val);
  return n !== null ? Number(n.toFixed(2)) : null;
}

function round3(val: unknown): number | null {
  const n = toValidNumber(val);
  return n !== null ? Math.round(n * 1000) / 1000 : null;
}

function average(values: number[], rounder: (v: number) => number | null): number | null {
  if (values.length === 0) {
    return null;
  }
  const sum = values.reduce((acc, v) => acc + v, 0);
  return rounder(sum / values.length);
}

function getAuditNumericValue(
  audits: Record<string, unknown> | null,
  key: string
): number | null {
  if (!audits) {
    return null;
  }
  const audit = audits[key];
  if (!isPlainObject(audit)) {
    return null;
  }
  return toValidNumber(audit['numericValue']);
}

function extractTtfbFallback(audits: Record<string, unknown> | null): number | null {
  if (!audits) {
    return null;
  }
  const metricsAudit = audits['metrics'];
  if (!isPlainObject(metricsAudit)) {
    return null;
  }
  const details = metricsAudit['details'];
  if (!isPlainObject(details)) {
    return null;
  }
  const items = details['items'];
  if (!Array.isArray(items) || items.length === 0) {
    return null;
  }
  const firstItem = items[0];
  if (!isPlainObject(firstItem)) {
    return null;
  }
  return toValidNumber(firstItem['timeToFirstByte']);
}

function extractRuntimeError(lhr: Record<string, unknown>): LighthouseRuntimeError | null {
  const raw = lhr['runtimeError'];
  if (!isPlainObject(raw)) {
    return null;
  }
  const code = nonEmptyString(raw['code']);
  if (code === 'NO_ERROR') {
    return null;
  }
  const message = nonEmptyString(raw['message']);
  if (!code && !message) {
    return null;
  }
  return {
    code: code ?? 'UNKNOWN_ERROR',
    message: message ?? 'Unknown Lighthouse runtime error',
  };
}

function extractFormFactor(lhr: Record<string, unknown>): 'mobile' | 'desktop' | 'unknown' {
  const configSettings = lhr['configSettings'];
  if (!isPlainObject(configSettings)) {
    return 'unknown';
  }
  const raw =
    nonEmptyString(configSettings['formFactor']) ??
    nonEmptyString(configSettings['emulatedFormFactor']);
  if (!raw) {
    return 'unknown';
  }
  const normalized = raw.toLowerCase();
  if (normalized === 'mobile' || normalized === 'desktop') {
    return normalized;
  }
  return 'unknown';
}

function resolveMetricValue(
  metric: LighthouseThresholdMetric,
  performanceScore: number | null,
  metrics: LighthouseMetrics
): number | null {
  switch (metric) {
    case 'performanceScore':
      return performanceScore;
    case 'lcpMs':
      return metrics.lcpMs;
    case 'fcpMs':
      return metrics.fcpMs;
    case 'cls':
      return metrics.cls;
    case 'ttfbMs':
      return metrics.ttfbMs;
    case 'inpMs':
      return metrics.responsiveness.metric === 'INP' ? metrics.responsiveness.valueMs : null;
    case 'tbtMs':
      return metrics.responsiveness.metric === 'TBT' ? metrics.responsiveness.valueMs : null;
  }
}

function evaluateDefaultThresholds(
  performanceScore: number | null,
  metrics: LighthouseMetrics
): LighthouseThresholdResult[] {
  const results: LighthouseThresholdResult[] = [];

  for (const metric of THRESHOLD_METRIC_KEYS) {
    if (metric === 'inpMs' && metrics.responsiveness.metric !== 'INP') {
      continue;
    }
    if (metric === 'tbtMs' && metrics.responsiveness.metric !== 'TBT') {
      continue;
    }

    const actual = resolveMetricValue(metric, performanceScore, metrics);
    if (actual === null) {
      continue;
    }

    const gate = DEFAULT_GOOGLE_GATES[metric];
    if (gate.higherIsBetter) {
      if (actual < gate.poorLimit) {
        results.push({
          metric,
          actual,
          limit: gate.poorLimit,
          passed: false,
          severity: 'failed',
        });
      } else if (actual < gate.goodLimit) {
        results.push({
          metric,
          actual,
          limit: gate.goodLimit,
          passed: true,
          severity: 'warning',
        });
      } else {
        results.push({
          metric,
          actual,
          limit: gate.goodLimit,
          passed: true,
          severity: 'passed',
        });
      }
    } else {
      if (actual > gate.poorLimit) {
        results.push({
          metric,
          actual,
          limit: gate.poorLimit,
          passed: false,
          severity: 'failed',
        });
      } else if (actual > gate.goodLimit) {
        results.push({
          metric,
          actual,
          limit: gate.goodLimit,
          passed: true,
          severity: 'warning',
        });
      } else {
        results.push({
          metric,
          actual,
          limit: gate.goodLimit,
          passed: true,
          severity: 'passed',
        });
      }
    }
  }

  return results;
}

function evaluateCustomThresholds(
  performanceScore: number | null,
  metrics: LighthouseMetrics,
  formFactor: 'mobile' | 'desktop' | 'unknown',
  config: LighthouseThresholdsConfig
): LighthouseThresholdResult[] {
  const formOverride: LighthouseThresholdLimits | undefined =
    formFactor === 'mobile'
      ? isPlainObject(config.mobile)
        ? config.mobile
        : undefined
      : formFactor === 'desktop'
        ? isPlainObject(config.desktop)
          ? config.desktop
          : undefined
        : undefined;

  const merged: LighthouseThresholdLimits = {};
  for (const metric of THRESHOLD_METRIC_KEYS) {
    const baseVal = toValidNumber(config[metric]);
    const overrideVal = formOverride ? toValidNumber(formOverride[metric]) : null;
    if (overrideVal !== null) {
      merged[metric] = overrideVal;
    } else if (baseVal !== null) {
      merged[metric] = baseVal;
    }
  }

  const results: LighthouseThresholdResult[] = [];
  for (const metric of THRESHOLD_METRIC_KEYS) {
    if (metric === 'inpMs' && metrics.responsiveness.metric !== 'INP') {
      continue;
    }
    if (metric === 'tbtMs' && metrics.responsiveness.metric !== 'TBT') {
      continue;
    }

    const limit = merged[metric];
    if (limit === undefined) {
      continue;
    }

    const actual = resolveMetricValue(metric, performanceScore, metrics);
    if (actual === null) {
      continue;
    }

    const passed = metric === 'performanceScore' ? actual >= limit : actual <= limit;
    results.push({
      metric,
      actual,
      limit,
      passed,
      severity: passed ? 'passed' : 'failed',
    });
  }

  return results;
}

function createEmptyReport(warnings: string[]): LighthouseReport {
  return {
    type: 'lighthouse',
    runs: [],
    summary: {
      totalRuns: 0,
      passedRuns: 0,
      failedRuns: 0,
      avgPerformanceScore: null,
      worstPerformanceScore: null,
      avgLcpMs: null,
      avgCls: null,
      avgTbtMs: null,
    },
    hasRuntimeErrors: false,
    warnings,
  };
}

export function parseLighthouse(
  inputs: unknown[],
  thresholds?: LighthouseThresholdsConfig
): LighthouseReport {
  const warnings: string[] = [];

  if (!Array.isArray(inputs)) {
    warnings.push('Lighthouse inputs must be an array of LHR objects');
    return createEmptyReport(warnings);
  }

  const runs: LighthouseRun[] = [];
  const hasCustomThresholds = thresholds !== undefined && isPlainObject(thresholds);

  for (let i = 0; i < inputs.length; i++) {
    const entry = inputs[i];
    if (!isPlainObject(entry)) {
      warnings.push(`Skipping invalid Lighthouse entry at index ${i}: expected a JSON object`);
      continue;
    }

    const rawCategories = entry['categories'];
    const rawAudits = entry['audits'];
    const runtimeError = extractRuntimeError(entry);

    const hasCategories = isPlainObject(rawCategories);
    const hasAudits = isPlainObject(rawAudits);

    if (!hasCategories && !hasAudits && runtimeError === null) {
      warnings.push(
        `Skipping malformed Lighthouse entry at index ${i}: missing categories, audits, and runtimeError`
      );
      continue;
    }

    const url =
      nonEmptyString(entry['finalDisplayedUrl']) ??
      nonEmptyString(entry['finalUrl']) ??
      nonEmptyString(entry['requestedUrl']) ??
      'unknown';

    const formFactor = extractFormFactor(entry);
    const fetchTime = nonEmptyString(entry['fetchTime']);

    let performanceScore: number | null = null;
    if (runtimeError === null && hasCategories) {
      const perfCategory = (rawCategories as Record<string, unknown>)['performance'];
      if (isPlainObject(perfCategory)) {
        const rawScore = perfCategory['score'];
        if (typeof rawScore === 'number' && Number.isFinite(rawScore)) {
          performanceScore = Math.max(0, Math.min(100, Math.round(rawScore * 100)));
        }
      }
    }

    const audits = hasAudits ? (rawAudits as Record<string, unknown>) : null;
    const lcpMs = round2(getAuditNumericValue(audits, 'largest-contentful-paint'));
    const fcpMs = round2(getAuditNumericValue(audits, 'first-contentful-paint'));
    const cls = round3(getAuditNumericValue(audits, 'cumulative-layout-shift'));
    const ttfbMs = round2(
      getAuditNumericValue(audits, 'server-response-time') ?? extractTtfbFallback(audits)
    );

    const inpRaw = getAuditNumericValue(audits, 'interaction-to-next-paint');
    const responsiveness: LighthouseResponsiveness =
      inpRaw !== null
        ? { metric: 'INP', valueMs: round2(inpRaw) }
        : { metric: 'TBT', valueMs: round2(getAuditNumericValue(audits, 'total-blocking-time')) };

    const metrics: LighthouseMetrics = {
      lcpMs,
      fcpMs,
      cls,
      ttfbMs,
      responsiveness,
    };

    const thresholdResults = hasCustomThresholds
      ? evaluateCustomThresholds(performanceScore, metrics, formFactor, thresholds)
      : evaluateDefaultThresholds(performanceScore, metrics);

    const hasFailedThreshold = thresholdResults.some((r) => !r.passed);
    const status: 'passed' | 'failed' =
      runtimeError !== null || hasFailedThreshold ? 'failed' : 'passed';

    runs.push({
      url,
      formFactor,
      fetchTime,
      performanceScore,
      metrics,
      runtimeError,
      thresholdResults,
      status,
    });
  }

  const totalRuns = runs.length;
  const passedRuns = runs.filter((r) => r.status === 'passed').length;
  const failedRuns = runs.filter((r) => r.status === 'failed').length;

  const validScores = runs
    .map((r) => r.performanceScore)
    .filter((v): v is number => v !== null);
  const validLcps = runs
    .map((r) => r.metrics.lcpMs)
    .filter((v): v is number => v !== null);
  const validClss = runs
    .map((r) => r.metrics.cls)
    .filter((v): v is number => v !== null);
  const validTbts = runs
    .filter((r) => r.metrics.responsiveness.metric === 'TBT')
    .map((r) => r.metrics.responsiveness.valueMs)
    .filter((v): v is number => v !== null);

  return {
    type: 'lighthouse',
    runs,
    summary: {
      totalRuns,
      passedRuns,
      failedRuns,
      avgPerformanceScore: average(validScores, round2),
      worstPerformanceScore: validScores.length > 0 ? validScores.reduce((min, v) => (v < min ? v : min), validScores[0]) : null,
      avgLcpMs: average(validLcps, round2),
      avgCls: average(validClss, round3),
      avgTbtMs: average(validTbts, round2),
    },
    hasRuntimeErrors: runs.some((r) => r.runtimeError !== null),
    warnings,
  };
}
