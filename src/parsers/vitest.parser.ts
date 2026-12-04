export interface VitestErrorDetails {
  message?: string;
  stack?: string;
  location?: {
    line: number;
    column: number;
  };
}

export type VitestNormalizedStatus = 'passed' | 'failed' | 'flaky' | 'skipped';

export interface VitestTest {
  title: string;
  fullName: string;
  ancestorTitles: string[];
  status: VitestNormalizedStatus;
  duration: number;
  error?: VitestErrorDetails;
  location?: {
    line: number;
    column: number;
  };
}

export interface VitestSuite {
  name: string;
  file: string;
  status: 'passed' | 'failed' | 'skipped';
  duration: number;
  message?: string;
  tests: VitestTest[];
}

export interface VitestStats {
  total: number;
  passed: number;
  failed: number;
  flaky: number;
  skipped: number;
  suitesTotal: number;
  suitesPassed: number;
  suitesFailed: number;
  duration: number;
  successRate: number;
}

export interface VitestReport {
  type: 'vitest';
  stats: VitestStats;
  suites: VitestSuite[];
  warnings: string[];
}

/**
 * Normalizes Vitest assertion statuses into Grimoir's canonical status union.
 */
export function normalizeVitestStatus(status: unknown): VitestNormalizedStatus {
  if (typeof status !== 'string') {
    return 'skipped';
  }
  const normalized = status.trim().toLowerCase();
  if (normalized === 'passed') {
    return 'passed';
  }
  if (normalized === 'failed') {
    return 'failed';
  }
  if (normalized === 'flaky') {
    return 'flaky';
  }
  if (['pending', 'skipped', 'todo', 'disabled'].includes(normalized)) {
    return 'skipped';
  }
  return 'skipped';
}

function sanitizeDuration(value: unknown): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
    return 0;
  }
  return Math.round(value * 100) / 100;
}

function parseLocation(rawLocation: unknown): { line: number; column: number } | undefined {
  if (!rawLocation || typeof rawLocation !== 'object') {
    return undefined;
  }
  const loc = rawLocation as Record<string, unknown>;
  const line = typeof loc['line'] === 'number' && Number.isFinite(loc['line']) ? loc['line'] : undefined;
  const column = typeof loc['column'] === 'number' && Number.isFinite(loc['column']) ? loc['column'] : undefined;
  if (line === undefined || column === undefined) {
    return undefined;
  }
  return { line, column };
}

function parseFailureError(
  failureMessages: unknown,
  location?: { line: number; column: number }
): VitestErrorDetails | undefined {
  const messages: string[] = Array.isArray(failureMessages)
    ? failureMessages.filter((m): m is string => typeof m === 'string' && m.trim().length > 0)
    : typeof failureMessages === 'string' && failureMessages.trim().length > 0
      ? [failureMessages]
      : [];

  if (messages.length === 0) {
    return undefined;
  }

  const combined = messages.join('\n\n');
  const firstLine = combined.split(/\r?\n/)[0]?.trim() || 'Test assertion failed';

  return {
    message: firstLine,
    stack: combined,
    ...(location ? { location } : {}),
  };
}

function createEmptyVitestReport(warnings: string[]): VitestReport {
  return {
    type: 'vitest',
    stats: {
      total: 0,
      passed: 0,
      failed: 0,
      flaky: 0,
      skipped: 0,
      suitesTotal: 0,
      suitesPassed: 0,
      suitesFailed: 0,
      duration: 0,
      successRate: 100,
    },
    suites: [],
    warnings,
  };
}

/**
 * Parses a Vitest JSON reporter output (`--reporter=json`) defensively into Grimoir's VitestReport.
 */
export function parseVitest(rawJson: unknown): VitestReport {
  const warnings: string[] = [];

  if (!rawJson || typeof rawJson !== 'object' || Array.isArray(rawJson)) {
    warnings.push('Vitest input is missing or not a valid JSON object.');
    return createEmptyVitestReport(warnings);
  }

  const raw = rawJson as Record<string, unknown>;
  const rawTestResults = raw['testResults'];

  if (!Array.isArray(rawTestResults)) {
    warnings.push('Vitest report is missing a valid "testResults" array.');
    return createEmptyVitestReport(warnings);
  }

  if (rawTestResults.length === 0) {
    warnings.push('Vitest report contains 0 test suites.');
    return createEmptyVitestReport(warnings);
  }

  const suites: VitestSuite[] = [];
  let total = 0;
  let passed = 0;
  let failed = 0;
  let flaky = 0;
  let skipped = 0;
  let suitesPassed = 0;
  let suitesFailed = 0;
  let totalDuration = 0;

  for (let i = 0; i < rawTestResults.length; i++) {
    const entry = rawTestResults[i];
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      warnings.push(`Skipped malformed test suite entry at index ${i}.`);
      continue;
    }

    const suiteObj = entry as Record<string, unknown>;
    const file = typeof suiteObj['name'] === 'string' && suiteObj['name'].trim().length > 0
      ? suiteObj['name'].trim()
      : `unknown-suite-${i + 1}`;

    const shortName = file.split(/[\\/]/).pop() || file;
    const suiteMessage = typeof suiteObj['message'] === 'string' && suiteObj['message'].trim().length > 0
      ? suiteObj['message'].trim()
      : undefined;

    const rawAssertions = Array.isArray(suiteObj['assertionResults']) ? suiteObj['assertionResults'] : [];
    const tests: VitestTest[] = [];
    let suiteTestsDuration = 0;
    let suiteHasFailure = false;
    let suiteHasPassed = false;

    for (let j = 0; j < rawAssertions.length; j++) {
      const rawAssertion = rawAssertions[j];
      if (!rawAssertion || typeof rawAssertion !== 'object' || Array.isArray(rawAssertion)) {
        warnings.push(`Skipped malformed assertion in "${shortName}" at index ${j}.`);
        continue;
      }

      const assertion = rawAssertion as Record<string, unknown>;
      const title = typeof assertion['title'] === 'string' && assertion['title'].trim().length > 0
        ? assertion['title'].trim()
        : `unnamed-test-${j + 1}`;

      const ancestorTitles = Array.isArray(assertion['ancestorTitles'])
        ? assertion['ancestorTitles'].filter((t): t is string => typeof t === 'string')
        : [];

      const fullName = typeof assertion['fullName'] === 'string' && assertion['fullName'].trim().length > 0
        ? assertion['fullName'].trim()
        : [...ancestorTitles, title].join(' > ');

      const status = normalizeVitestStatus(assertion['status']);
      const duration = sanitizeDuration(assertion['duration']);
      const location = parseLocation(assertion['location']);
      const error = status === 'failed' ? parseFailureError(assertion['failureMessages'], location) : undefined;

      total++;
      suiteTestsDuration += duration;

      if (status === 'passed') {
        passed++;
        suiteHasPassed = true;
      } else if (status === 'failed') {
        failed++;
        suiteHasFailure = true;
      } else if (status === 'flaky') {
        flaky++;
        suiteHasFailure = true;
      } else {
        skipped++;
      }

      tests.push({
        title,
        fullName,
        ancestorTitles,
        status,
        duration,
        ...(error ? { error } : {}),
        ...(location ? { location } : {}),
      });
    }

    const rawSuiteStatus = typeof suiteObj['status'] === 'string' ? suiteObj['status'].trim().toLowerCase() : '';
    const isSuiteExplicitlyFailed = rawSuiteStatus === 'failed' || suiteHasFailure;

    // Handle suite-level runtime/import errors when assertionResults is empty
    if (isSuiteExplicitlyFailed && tests.length === 0) {
      total++;
      failed++;
      suiteHasFailure = true;
      tests.push({
        title: `${shortName} (Suite Error)`,
        fullName: `${shortName} > Suite Execution Error`,
        ancestorTitles: [],
        status: 'failed',
        duration: 0,
        error: {
          message: suiteMessage ? suiteMessage.split(/\r?\n/)[0].trim() : 'Test suite failed to execute',
          ...(suiteMessage ? { stack: suiteMessage } : {}),
        },
      });
    }

    const startTime = typeof suiteObj['startTime'] === 'number' && Number.isFinite(suiteObj['startTime'])
      ? suiteObj['startTime']
      : undefined;
    const endTime = typeof suiteObj['endTime'] === 'number' && Number.isFinite(suiteObj['endTime'])
      ? suiteObj['endTime']
      : undefined;

    const suiteDuration =
      startTime !== undefined && endTime !== undefined && endTime >= startTime
        ? sanitizeDuration(endTime - startTime)
        : sanitizeDuration(suiteTestsDuration);

    totalDuration += suiteDuration;

    const suiteStatus: VitestSuite['status'] = isSuiteExplicitlyFailed
      ? 'failed'
      : suiteHasPassed || rawSuiteStatus === 'passed'
        ? 'passed'
        : 'skipped';

    if (suiteStatus === 'failed') {
      suitesFailed++;
    } else if (suiteStatus === 'passed') {
      suitesPassed++;
    }

    suites.push({
      name: shortName,
      file,
      status: suiteStatus,
      duration: suiteDuration,
      ...(suiteMessage ? { message: suiteMessage } : {}),
      tests,
    });
  }

  const successRate = total > 0 ? Math.round((passed / total) * 100) : 100;

  return {
    type: 'vitest',
    stats: {
      total,
      passed,
      failed,
      flaky,
      skipped,
      suitesTotal: suites.length,
      suitesPassed,
      suitesFailed,
      duration: Math.round(totalDuration * 100) / 100,
      successRate,
    },
    suites,
    warnings,
  };
}
