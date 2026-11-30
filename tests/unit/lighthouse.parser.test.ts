import { describe, test, expect } from 'bun:test';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
  parseLighthouse,
  type LighthouseThresholdsConfig,
} from '../../src/parsers/lighthouse.parser';

const fixturesDir = join(__dirname, '../fixtures/lighthouse');

function loadFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(fixturesDir, name), 'utf-8'));
}

describe('Lighthouse Parser', () => {
  test('parses a passing desktop LHR with normalized score, rounded metrics, and no failures', () => {
    const desktopPass = loadFixture('desktop-pass.json');
    const report = parseLighthouse([desktopPass]);

    expect(report.type).toBe('lighthouse');
    expect(report.warnings).toEqual([]);
    expect(report.hasRuntimeErrors).toBe(false);
    expect(report.runs).toHaveLength(1);

    const run = report.runs[0];
    expect(run.url).toBe('https://example.com/');
    expect(run.formFactor).toBe('desktop');
    expect(run.fetchTime).toBe('2026-11-22T10:00:00.000Z');
    expect(run.performanceScore).toBe(96);
    expect(run.metrics).toEqual({
      lcpMs: 1234.57,
      fcpMs: 612.34,
      cls: 0.023,
      ttfbMs: 180.5,
      responsiveness: {
        metric: 'TBT',
        valueMs: 45.13,
      },
    });
    expect(run.runtimeError).toBeNull();
    expect(run.status).toBe('passed');
    expect(run.thresholdResults.every((r) => r.passed)).toBe(true);
    expect(run.thresholdResults.some((r) => r.severity === 'warning' || r.severity === 'failed')).toBe(false);

    expect(report.summary).toEqual({
      totalRuns: 1,
      passedRuns: 1,
      failedRuns: 0,
      avgPerformanceScore: 96,
      worstPerformanceScore: 96,
      avgLcpMs: 1234.57,
      avgCls: 0.023,
      avgTbtMs: 45.13,
    });
  });

  test('parses a poor mobile LHR with fallback URL, emulatedFormFactor, fallback TTFB, and default Poor/Warning gates', () => {
    const mobilePoor = loadFixture('mobile-poor.json');
    const report = parseLighthouse([mobilePoor]);

    expect(report.warnings).toEqual([]);
    expect(report.runs).toHaveLength(1);

    const run = report.runs[0];
    expect(run.url).toBe('https://example.com/checkout?step=1');
    expect(run.formFactor).toBe('mobile');
    expect(run.performanceScore).toBe(42);
    expect(run.metrics.lcpMs).toBe(4820.12);
    expect(run.metrics.fcpMs).toBe(2450.5);
    expect(run.metrics.cls).toBe(0.313);
    expect(run.metrics.ttfbMs).toBe(1120.75);
    expect(run.metrics.responsiveness).toEqual({
      metric: 'TBT',
      valueMs: 750.4,
    });
    expect(run.status).toBe('failed');

    const byMetric = new Map(run.thresholdResults.map((r) => [r.metric, r]));
    expect(byMetric.get('performanceScore')).toEqual({
      metric: 'performanceScore',
      actual: 42,
      limit: 50,
      passed: false,
      severity: 'failed',
    });
    expect(byMetric.get('lcpMs')).toEqual({
      metric: 'lcpMs',
      actual: 4820.12,
      limit: 4000,
      passed: false,
      severity: 'failed',
    });
    expect(byMetric.get('cls')).toEqual({
      metric: 'cls',
      actual: 0.313,
      limit: 0.25,
      passed: false,
      severity: 'failed',
    });
    expect(byMetric.get('tbtMs')).toEqual({
      metric: 'tbtMs',
      actual: 750.4,
      limit: 600,
      passed: false,
      severity: 'failed',
    });
    expect(byMetric.get('fcpMs')).toEqual({
      metric: 'fcpMs',
      actual: 2450.5,
      limit: 1800,
      passed: true,
      severity: 'warning',
    });
    expect(byMetric.get('ttfbMs')).toEqual({
      metric: 'ttfbMs',
      actual: 1120.75,
      limit: 800,
      passed: true,
      severity: 'warning',
    });
    expect(byMetric.has('inpMs')).toBe(false);
  });

  test('prefers INP over TBT when CrUX interaction-to-next-paint is present and treats Needs Improvement as warning', () => {
    const inpCrux = loadFixture('inp-crux.json');
    const report = parseLighthouse([inpCrux]);

    expect(report.warnings).toEqual([]);
    expect(report.runs).toHaveLength(1);

    const run = report.runs[0];
    expect(run.performanceScore).toBe(82);
    expect(run.metrics.responsiveness).toEqual({
      metric: 'INP',
      valueMs: 185.45,
    });
    expect(run.status).toBe('passed');

    const scoreThreshold = run.thresholdResults.find((r) => r.metric === 'performanceScore');
    expect(scoreThreshold).toEqual({
      metric: 'performanceScore',
      actual: 82,
      limit: 90,
      passed: true,
      severity: 'warning',
    });

    const inpThreshold = run.thresholdResults.find((r) => r.metric === 'inpMs');
    expect(inpThreshold?.passed).toBe(true);
    expect(run.thresholdResults.some((r) => r.metric === 'tbtMs')).toBe(false);

    expect(report.summary.avgTbtMs).toBeNull();
  });

  test('escalates runtimeError to failed and forces performanceScore to null (never 0)', () => {
    const runtimeError = loadFixture('runtime-error.json');
    const report = parseLighthouse([runtimeError]);

    expect(report.hasRuntimeErrors).toBe(true);
    expect(report.runs).toHaveLength(1);

    const run = report.runs[0];
    expect(run.url).toBe('https://example.com/broken');
    expect(run.performanceScore).toBeNull();
    expect(run.runtimeError).toEqual({
      code: 'PROTOCOL_TIMEOUT',
      message: 'Waiting for DevTools protocol response has exceeded the allotted time.',
    });
    expect(run.status).toBe('failed');
    expect(report.summary.avgPerformanceScore).toBeNull();
    expect(report.summary.worstPerformanceScore).toBeNull();

    // Even if score is numeric, presence of runtimeError forces performanceScore to null
    const runtimeErrorWithScore = {
      ...(runtimeError as Record<string, unknown>),
      categories: { performance: { score: 0.91 } },
    };
    const reportWithScore = parseLighthouse([runtimeErrorWithScore]);
    expect(reportWithScore.runs[0].performanceScore).toBeNull();
    expect(reportWithScore.runs[0].status).toBe('failed');
  });

  test('supports partial custom thresholds, formFactor overrides, and inpMs/tbtMs mutual exclusion', () => {
    const desktopPass = loadFixture('desktop-pass.json');
    const mobilePoor = loadFixture('mobile-poor.json');
    const inpCrux = loadFixture('inp-crux.json');

    // Partial config: only performanceScore is gated; omitted metrics are NOT evaluated
    const partialConfig: LighthouseThresholdsConfig = {
      performanceScore: 90,
    };
    const partialReport = parseLighthouse([mobilePoor], partialConfig);
    expect(partialReport.runs[0].thresholdResults).toHaveLength(1);
    expect(partialReport.runs[0].thresholdResults[0]).toEqual({
      metric: 'performanceScore',
      actual: 42,
      limit: 90,
      passed: false,
      severity: 'failed',
    });

    // FormFactor overrides: desktop tighter (1000ms -> fails 1234.57), mobile looser (5000ms -> passes 4820.12)
    const overrideConfig: LighthouseThresholdsConfig = {
      lcpMs: 2500,
      desktop: { lcpMs: 1000 },
      mobile: { lcpMs: 5000 },
    };
    const overrideReport = parseLighthouse([desktopPass, mobilePoor], overrideConfig);
    expect(overrideReport.runs[0].status).toBe('failed');
    expect(overrideReport.runs[0].thresholdResults[0]).toEqual({
      metric: 'lcpMs',
      actual: 1234.57,
      limit: 1000,
      passed: false,
      severity: 'failed',
    });
    expect(overrideReport.runs[1].status).toBe('passed');
    expect(overrideReport.runs[1].thresholdResults[0].passed).toBe(true);
    expect(overrideReport.runs[1].thresholdResults[0].limit).toBe(5000);

    // Mutual exclusion: inpMs only on INP runs, tbtMs only on TBT runs
    const respConfig: LighthouseThresholdsConfig = {
      tbtMs: 50,
      inpMs: 200,
    };
    const respReport = parseLighthouse([desktopPass, inpCrux], respConfig);
    expect(respReport.runs[0].thresholdResults.map((r) => r.metric)).toEqual(['tbtMs']);
    expect(respReport.runs[0].thresholdResults[0].passed).toBe(true);
    expect(respReport.runs[1].thresholdResults.map((r) => r.metric)).toEqual(['inpMs']);
    expect(respReport.runs[1].thresholdResults[0].passed).toBe(true);
  });

  test('computes multi-run summary averages over non-null values only and isolates avgTbtMs to TBT runs', () => {
    const desktopPass = loadFixture('desktop-pass.json');
    const mobilePoor = loadFixture('mobile-poor.json');
    const inpCrux = loadFixture('inp-crux.json');
    const runtimeError = loadFixture('runtime-error.json');

    const report = parseLighthouse([desktopPass, mobilePoor, inpCrux, runtimeError]);

    expect(report.summary).toEqual({
      totalRuns: 4,
      passedRuns: 2,
      failedRuns: 2,
      avgPerformanceScore: 73.33,
      worstPerformanceScore: 42,
      avgLcpMs: 2718.23,
      avgCls: 0.129,
      avgTbtMs: 397.76,
    });
    expect(report.hasRuntimeErrors).toBe(true);
  });

  test('skips malformed/non-object entries with ingestion warnings without throwing', () => {
    const malformed = loadFixture('malformed.json');
    const desktopPass = loadFixture('desktop-pass.json');

    const report = parseLighthouse([
      null,
      undefined,
      'not-an-object',
      123,
      ['nested'],
      malformed,
      desktopPass,
    ]);

    expect(report.runs).toHaveLength(1);
    expect(report.runs[0].url).toBe('https://example.com/');
    expect(report.warnings).toHaveLength(6);
  });

  test('handles empty array, non-array input, non-finite scores, and missing URL/formFactor defensively', () => {
    const emptyReport = parseLighthouse([]);
    expect(emptyReport).toEqual({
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
      warnings: [],
    });

    const nonArrayReport = parseLighthouse(null as unknown as unknown[]);
    expect(nonArrayReport.runs).toEqual([]);
    expect(nonArrayReport.warnings.length).toBeGreaterThan(0);

    const weirdScores = parseLighthouse([
      {
        categories: { performance: { score: Number.NaN } },
        audits: {},
      },
      {
        categories: { performance: { score: Number.POSITIVE_INFINITY } },
        audits: {},
      },
      {
        categories: { performance: { score: '0.88' } },
        audits: {},
      },
    ]);

    expect(weirdScores.runs).toHaveLength(3);
    for (const run of weirdScores.runs) {
      expect(run.performanceScore).toBeNull();
      expect(run.url).toBe('unknown');
      expect(run.formFactor).toBe('unknown');
      expect(run.fetchTime).toBeNull();
    }
  });
});
