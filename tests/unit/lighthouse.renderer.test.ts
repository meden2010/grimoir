import { describe, test, expect } from 'bun:test';
import { renderLighthouseSection } from '../../src/report/lighthouse.renderer';
import { generateHTML, buildFailures } from '../../src/report/template';
import type { LighthouseReport } from '../../src/parsers/lighthouse.parser';
import type { PlaywrightReport } from '../../src/parsers/playwright.parser';
import type { K6Report } from '../../src/parsers/k6.parser';

const emptyPlaywright: PlaywrightReport = {
  type: 'playwright',
  stats: { total: 0, passed: 0, failed: 0, skipped: 0, duration: 0 },
  suites: [],
};

const passingPlaywright: PlaywrightReport = {
  type: 'playwright',
  stats: { total: 2, passed: 2, failed: 0, skipped: 0, duration: 1200 },
  suites: [
    {
      title: 'Smoke',
      specs: [
        { title: 'loads home', ok: true, tests: [{ status: 'expected', results: [{ status: 'passed', duration: 600 }] }] },
        { title: 'loads login', ok: true, tests: [{ status: 'expected', results: [{ status: 'passed', duration: 600 }] }] },
      ],
    },
  ],
};

const sampleK6: K6Report = {
  type: 'k6',
  stats: {
    totalRequests: 200,
    failedRequests: 0,
    successRate: 100,
    totalScenarios: 2,
    passedScenarios: 2,
    duration: 5000,
  },
  metrics: {
    p95LatencyMs: 250,
    medLatencyMs: 120,
    errorRatePercent: 0,
    throughputRps: 40,
  },
  thresholds: {
    status: 'passed',
    total: 1,
    passed: 1,
    failed: 0,
    items: [
      {
        name: 'p(95)<500',
        metric: 'http_req_duration',
        pass: true,
        actualValue: '250 ms',
        reason: 'Threshold met',
      },
    ],
  },
  checks: [],
  httpPhases: [],
  endpoints: [],
  customMetrics: [],
  warnings: [],
  scenarios: {
    smoke: { vus: 5, iterations: 100, status: 'passed', reason: 'Completed' },
    load: { vus: 10, iterations: 100, status: 'passed', reason: 'Completed' },
  },
};

const makePassingLighthouse = (): LighthouseReport => ({
  type: 'lighthouse',
  runs: [
    {
      url: 'https://example.com/',
      formFactor: 'desktop',
      fetchTime: '2026-11-22T12:00:00.000Z',
      performanceScore: 96,
      metrics: {
        lcpMs: 1200,
        fcpMs: 800,
        cls: 0.02,
        ttfbMs: 180,
        responsiveness: { metric: 'TBT', valueMs: 45 },
      },
      runtimeError: null,
      thresholdResults: [
        { metric: 'performanceScore', actual: 96, limit: 90, passed: true, severity: 'passed' },
      ],
      status: 'passed',
    },
    {
      url: 'https://example.com/checkout',
      formFactor: 'mobile',
      fetchTime: '2026-11-22T12:01:00.000Z',
      performanceScore: 78,
      metrics: {
        lcpMs: 3100,
        fcpMs: 2100,
        cls: 0.14,
        ttfbMs: 950,
        responsiveness: { metric: 'INP', valueMs: 280 },
      },
      runtimeError: null,
      thresholdResults: [
        { metric: 'performanceScore', actual: 78, limit: 90, passed: true, severity: 'warning' },
        { metric: 'lcpMs', actual: 3100, limit: 2500, passed: true, severity: 'warning' },
      ],
      status: 'passed',
    },
  ],
  summary: {
    totalRuns: 2,
    passedRuns: 2,
    failedRuns: 0,
    avgPerformanceScore: 87,
    worstPerformanceScore: 78,
    avgLcpMs: 2150,
    avgCls: 0.08,
    avgTbtMs: 45,
  },
  hasRuntimeErrors: false,
  warnings: [],
});

const makeFailingLighthouse = (): LighthouseReport => ({
  type: 'lighthouse',
  runs: [
    {
      url: 'https://example.com/slow',
      formFactor: 'mobile',
      fetchTime: '2026-11-22T12:05:00.000Z',
      performanceScore: 38,
      metrics: {
        lcpMs: 5200,
        fcpMs: 3400,
        cls: 0.35,
        ttfbMs: 2100,
        responsiveness: { metric: 'TBT', valueMs: 780 },
      },
      runtimeError: null,
      thresholdResults: [
        { metric: 'performanceScore', actual: 38, limit: 50, passed: false, severity: 'failed' },
        { metric: 'lcpMs', actual: 5200, limit: 4000, passed: false, severity: 'failed' },
        { metric: 'cls', actual: 0.35, limit: 0.25, passed: false, severity: 'failed' },
      ],
      status: 'failed',
    },
    {
      url: 'https://example.com/crash',
      formFactor: 'desktop',
      fetchTime: '2026-11-22T12:06:00.000Z',
      performanceScore: null,
      metrics: {
        lcpMs: null,
        fcpMs: null,
        cls: null,
        ttfbMs: null,
        responsiveness: { metric: 'TBT', valueMs: null },
      },
      runtimeError: {
        code: 'FAILED_DOCUMENT_REQUEST',
        message: 'Page failed to load due to net::ERR_CONNECTION_REFUSED',
      },
      thresholdResults: [],
      status: 'failed',
    },
  ],
  summary: {
    totalRuns: 2,
    passedRuns: 0,
    failedRuns: 2,
    avgPerformanceScore: 38,
    worstPerformanceScore: 38,
    avgLcpMs: 5200,
    avgCls: 0.35,
    avgTbtMs: 780,
  },
  hasRuntimeErrors: true,
  warnings: [],
});

describe('renderLighthouseSection', () => {
  test('renders clean empty state for null or empty LighthouseReport', () => {
    const nullHtml = renderLighthouseSection(null);
    expect(nullHtml).toContain('lh-empty-state');
    expect(nullHtml).toContain('No Lighthouse Data Available');

    const emptyReport: LighthouseReport = {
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
    };
    expect(renderLighthouseSection(emptyReport)).toContain('lh-empty-state');
  });

  test('renders SVG gauge, 5 CWV cards, thresholds box, and multi-run selector table', () => {
    const html = renderLighthouseSection(makePassingLighthouse());

    // Gauge & selected run metadata
    expect(html).toContain('id="lhScoreGauge"');
    expect(html).toContain('lh-gauge-ring');
    expect(html).toContain('data-score="96"');
    expect(html).toContain('id="lhScoreValue"');
    expect(html).toContain('id="lhSelectedUrl"');
    expect(html).toContain('id="lhSelectedFormFactor"');
    expect(html).toContain('id="lhSelectedStatus"');

    // Five CWV cards
    expect(html).toContain('id="lhCardLcp"');
    expect(html).toContain('id="lhCardCls"');
    expect(html).toContain('id="lhCardResp"');
    expect(html).toContain('id="lhCardFcp"');
    expect(html).toContain('id="lhCardTtfb"');
    expect(html).toContain('id="lhValLcp"');
    expect(html).toContain('id="lhValCls"');
    expect(html).toContain('id="lhValResp"');
    expect(html).toContain('id="lhValFcp"');
    expect(html).toContain('id="lhValTtfb"');
    expect(html).toContain('id="lhLabelResp"');
    expect(html).toContain('TBT (Lab)');
    expect(html).toContain('lh-status-good');

    // Thresholds container & multi-run selector table
    expect(html).toContain('id="lhRunThresholds"');
    expect(html).toContain('lh-runs-table');
    expect(html).toContain('lh-run-row');
    expect(html).toContain('data-lh-run-index="0"');
    expect(html).toContain('data-lh-run-index="1"');
    expect(html).toContain('aria-current="true"');
    expect(html).toContain('class="lh-run-select-btn');
    expect(html).toContain('aria-pressed="true"');
  });

  test('renders INP label when first run uses CrUX INP responsiveness', () => {
    const report = makePassingLighthouse();
    report.runs = [report.runs[1]];
    const html = renderLighthouseSection(report);

    expect(html).toContain('id="lhLabelResp"');
    expect(html).toContain('>INP<');
    expect(html).toContain('lh-status-warn');
    expect(html).toContain('Needs Improvement Advisories');
  });

  test('escapes XSS payloads in URL, runtimeError, and warnings', () => {
    const xssPayload = '<script>alert("xss")</script>';
    const report: LighthouseReport = {
      type: 'lighthouse',
      runs: [
        {
          url: `https://evil.example/${xssPayload}`,
          formFactor: 'mobile',
          fetchTime: null,
          performanceScore: null,
          metrics: {
            lcpMs: null,
            fcpMs: null,
            cls: null,
            ttfbMs: null,
            responsiveness: { metric: 'TBT', valueMs: null },
          },
          runtimeError: {
            code: `ERR_${xssPayload}`,
            message: `Crash: ${xssPayload}`,
          },
          thresholdResults: [],
          status: 'failed',
        },
      ],
      summary: {
        totalRuns: 1,
        passedRuns: 0,
        failedRuns: 1,
        avgPerformanceScore: null,
        worstPerformanceScore: null,
        avgLcpMs: null,
        avgCls: null,
        avgTbtMs: null,
      },
      hasRuntimeErrors: true,
      warnings: [`Malformed entry: ${xssPayload}`],
    };

    const html = renderLighthouseSection(report);
    expect(html).not.toContain(xssPayload);
    expect(html).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
    expect(html).toContain('data-score=""');
    expect(html).toContain('lh-status-na');
  });
});

describe('buildFailures with Lighthouse', () => {
  test('emits Lighthouse threshold and runtimeError failures with duration: 0 and ignores warnings', () => {
    const failingLh = makeFailingLighthouse();
    const failures = buildFailures(emptyPlaywright, null, failingLh);

    expect(failures.length).toBe(4);
    for (const f of failures) {
      expect(f.type).toBe('Performance');
      expect(f.duration).toBe(0);
    }

    const thresholdFailures = failures.filter((f) => f.suite === 'Lighthouse Thresholds');
    expect(thresholdFailures.length).toBe(3);
    expect(thresholdFailures[0].test).toBe('https://example.com/slow (mobile) — performanceScore');

    const runtimeFailures = failures.filter((f) => f.suite === 'Lighthouse Runtime');
    expect(runtimeFailures.length).toBe(1);
    expect(runtimeFailures[0].test).toBe('https://example.com/crash (desktop) — Runtime Error');
    expect(runtimeFailures[0].error).toContain('FAILED_DOCUMENT_REQUEST');

    // Warning-only Lighthouse report must emit 0 failures
    const passingLh = makePassingLighthouse();
    expect(buildFailures(emptyPlaywright, null, passingLh)).toHaveLength(0);
  });
});

describe('generateHTML Lighthouse integration & gating', () => {
  test('wraps lighthouseSection and lighthouseData in safe() without double-escaping and escapes < in JSON', () => {
    const lh = makePassingLighthouse();
    lh.runs[0].url = 'https://example.com/?a=1&b=<tag>';

    const html = generateHTML(passingPlaywright, null, { runs: [], tests: {} }, lh);

    // Rendered HTML is not double-escaped
    expect(html).toContain('<div class="lh-section');
    expect(html).toContain('id="lhScoreGauge"');
    expect(html).not.toContain('&lt;div class=&quot;lh-section');

    // JSON payload is raw JSON with '<' escaped as \u003c
    expect(html).toContain('const lighthouseData = {"type":"lighthouse"');
    expect(html).toContain('\\u003ctag>');
    expect(html).not.toContain('const lighthouseData = {&quot;');
  });

  test('Lighthouse-only report does NOT trigger UNVERIFIED, hides k6 requests card, and counts Lighthouse runs in totalPerformanceScenarios', () => {
    const lh = makePassingLighthouse();
    const html = generateHTML(passingPlaywright, null, { runs: [], tests: {} }, lh);

    // hasNoK6Thresholds must be false when k6 === null
    expect(html).not.toContain('UNVERIFIED');
    expect(html).not.toContain('No k6 thresholds configured');
    expect(html).toContain('HEALTHY');

    // k6 sub-block is hidden when k6 === null, while Lighthouse Overview sub-block is rendered
    expect(html).toContain('flex flex-col gap-2.5 hidden');
    expect(html).toContain('Lighthouse · Frontend Web Vitals');
    expect(html).toContain('data-goto-subtab="lighthouse"');

    // totalPerformanceScenarios includes lighthouse.summary.totalRuns (2)
    expect(html).toContain('data-target="2"');

    // Sub-tab visibility: k6 hidden, Lighthouse active
    expect(html).toContain('class="perf-subtab-btn active"');
    expect(html).toContain('<span class="tab-badge">2</span>');
  });

  test('combined k6 + Lighthouse sums scenarios + runs in totalPerformanceScenarios and defaults active subtab to k6', () => {
    const lh = makePassingLighthouse();
    const html = generateHTML(passingPlaywright, sampleK6, { runs: [], tests: {} }, lh);

    // 2 k6 scenarios + 2 Lighthouse runs = 4 in Performance badge and breakdown
    expect(html).toContain('>4</span><span class="font-body-md text-on-surface-variant text-xs ml-1">Performance</span>');
    // Both k6 and Lighthouse sub-blocks are rendered inside Performance Summary
    expect(html).toContain('k6 · Load Performance');
    expect(html).toContain('Lighthouse · Frontend Web Vitals');
    expect(html).not.toContain('flex flex-col gap-2.5 hidden');
  });

  test('renders duration: 0 Lighthouse failures as em-dash (—) in failure drawer', () => {
    const lh = makeFailingLighthouse();
    const html = generateHTML(passingPlaywright, null, { runs: [], tests: {} }, lh);

    expect(html).toContain('https://example.com/slow (mobile) — performanceScore');
    expect(html).toContain('https://example.com/crash (desktop) — Runtime Error');
    expect(html).toContain('>—</td>');
  });
});
