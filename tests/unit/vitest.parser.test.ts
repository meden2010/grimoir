import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'fs';
import { join } from 'path';
import { normalizeVitestStatus, parseVitest } from '../../src/parsers/vitest.parser';

const fixturesDir = join(__dirname, '../fixtures/vitest');

function loadFixture(name: string): unknown {
  return JSON.parse(readFileSync(join(fixturesDir, name), 'utf-8'));
}

describe('Vitest Parser', () => {
  it('normalizeVitestStatus maps Vitest statuses into Grimoir canonical statuses', () => {
    expect(normalizeVitestStatus('passed')).toBe('passed');
    expect(normalizeVitestStatus('failed')).toBe('failed');
    expect(normalizeVitestStatus('flaky')).toBe('flaky');
    expect(normalizeVitestStatus('pending')).toBe('skipped');
    expect(normalizeVitestStatus('skipped')).toBe('skipped');
    expect(normalizeVitestStatus('todo')).toBe('skipped');
    expect(normalizeVitestStatus('disabled')).toBe('skipped');
    expect(normalizeVitestStatus(undefined)).toBe('skipped');
    expect(normalizeVitestStatus('unknown-state')).toBe('skipped');
  });

  it('parses a standard successful Vitest JSON report accurately', () => {
    const raw = loadFixture('standard-success.json');
    const report = parseVitest(raw);

    expect(report.type).toBe('vitest');
    expect(report.warnings).toEqual([]);
    expect(report.stats).toEqual({
      total: 3,
      passed: 3,
      failed: 0,
      flaky: 0,
      skipped: 0,
      suitesTotal: 2,
      suitesPassed: 2,
      suitesFailed: 0,
      duration: 225,
      successRate: 100,
    });

    expect(report.suites).toHaveLength(2);
    expect(report.suites[0].name).toBe('math.test.ts');
    expect(report.suites[0].status).toBe('passed');
    expect(report.suites[0].duration).toBe(145);
    expect(report.suites[0].tests[0].ancestorTitles).toEqual(['MathUtils', 'add']);
    expect(report.suites[0].tests[0].fullName).toBe('MathUtils add should sum two positive integers');
  });

  it('parses failures, skipped/todo tests, failure locations, and suite-level runtime errors', () => {
    const raw = loadFixture('with-failures.json');
    const report = parseVitest(raw);

    expect(report.stats.total).toBe(6); // 5 assertions + 1 suite-level import error
    expect(report.stats.passed).toBe(2);
    expect(report.stats.failed).toBe(2);
    expect(report.stats.skipped).toBe(2);
    expect(report.stats.suitesTotal).toBe(3);
    expect(report.stats.suitesPassed).toBe(1);
    expect(report.stats.suitesFailed).toBe(2);
    expect(report.stats.successRate).toBe(33);

    const failedAssertion = report.suites[0].tests[1];
    expect(failedAssertion.status).toBe('failed');
    expect(failedAssertion.error?.message).toBe('AssertionError: expected true to be false');
    expect(failedAssertion.error?.stack).toContain('token.test.ts:42:18');
    expect(failedAssertion.location).toEqual({ line: 42, column: 18 });

    const brokenSuite = report.suites[1];
    expect(brokenSuite.status).toBe('failed');
    expect(brokenSuite.tests).toHaveLength(1);
    expect(brokenSuite.tests[0].status).toBe('failed');
    expect(brokenSuite.tests[0].title).toContain('Suite Error');
    expect(brokenSuite.tests[0].error?.message).toContain("Cannot find module './missing-dependency'");
  });

  it('handles empty testResults and non-object inputs defensively without division by zero', () => {
    const emptyReport = parseVitest(loadFixture('empty.json'));
    expect(emptyReport.stats.total).toBe(0);
    expect(emptyReport.stats.successRate).toBe(100);
    expect(emptyReport.suites).toEqual([]);
    expect(emptyReport.warnings).toContain('Vitest report contains 0 test suites.');

    const nullReport = parseVitest(null);
    expect(nullReport.stats.total).toBe(0);
    expect(nullReport.stats.successRate).toBe(100);
    expect(nullReport.warnings.length).toBeGreaterThan(0);

    const missingArrayReport = parseVitest({});
    expect(missingArrayReport.stats.total).toBe(0);
    expect(missingArrayReport.warnings).toContain('Vitest report is missing a valid "testResults" array.');
  });

  it('skips malformed entries, clamps negative durations, and preserves flaky status', () => {
    const report = parseVitest(loadFixture('malformed.json'));

    expect(report.warnings).toHaveLength(2);
    expect(report.suites).toHaveLength(1);
    expect(report.suites[0].name).toBe('unknown-suite-2');
    expect(report.suites[0].tests).toHaveLength(1);
    expect(report.suites[0].tests[0].status).toBe('flaky');
    expect(report.suites[0].tests[0].duration).toBe(0);
    expect(report.stats.flaky).toBe(1);
  });
});
