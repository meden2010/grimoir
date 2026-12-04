export interface PlaywrightAttachment {
  name: string;
  contentType: string;
  path?: string;
  body?: string;
}

export interface PlaywrightErrorDetails {
  message?: string;
  stack?: string;
  location?: {
    file: string;
    column: number;
    line: number;
  };
  snippet?: string;
}

export interface PlaywrightResult {
  status: 'passed' | 'failed' | 'skipped' | 'timedOut' | 'interrupted';
  duration: number;
  error?: PlaywrightErrorDetails;
  errors: PlaywrightErrorDetails[];
  steps?: PlaywrightTestStep[];
  attachments?: PlaywrightAttachment[];
}

export interface PlaywrightJsonTest {
  projectName?: string;
  expectedStatus?: string;
  status?: string;
  results: PlaywrightResult[];
}

export interface PlaywrightSpec {
  title: string;
  ok?: boolean;
  tests?: PlaywrightJsonTest[];
}

export interface PlaywrightTestStep {
  title: string;
  category?: string;
  duration: number;
  startTime?: string;
  error?: string;
  steps?: PlaywrightTestStep[];
}

export interface PlaywrightTest {
  title: string;
  status: 'passed' | 'failed' | 'flaky' | 'skipped';
  duration: number;
  error?: PlaywrightErrorDetails | string;
  steps?: PlaywrightTestStep[];
  attachments?: PlaywrightAttachment[];
  projectName?: string;
  results?: PlaywrightResult[];
}

export interface PlaywrightSuite {
  title: string;
  file?: string;
  specs?: PlaywrightSpec[];
  tests?: PlaywrightTest[];
  suites?: PlaywrightSuite[];
}

export interface PlaywrightReport {
  type: 'playwright';
  stats: {
    total: number;
    passed: number;
    failed: number;
    flaky?: number;
    skipped: number;
    duration: number;
  };
  suites: PlaywrightSuite[];
}

export function normalizeStatus(status: unknown): PlaywrightTest['status'] {
  if (typeof status !== 'string') {
    return 'skipped';
  }
  if (['passed', 'expected'].includes(status)) {
    return 'passed';
  }
  if (status === 'flaky') {
    return 'flaky';
  }
  if (['failed', 'timedOut', 'interrupted', 'unexpected'].includes(status)) {
    return 'failed';
  }
  return 'skipped';
}

// ⚡ Bolt Optimization:
// Passing an accumulator array (`tests`) as an argument to mutate in-place rather than using `.push(...recursiveCall())`.
// This prevents O(N^2) memory allocations and reduces garbage collection overhead when parsing deeply nested suites.
function extractTests(suites: PlaywrightSuite[], tests: PlaywrightTest[] = []): PlaywrightTest[] {
  if (!Array.isArray(suites)) {
    return tests;
  }

  for (const suite of suites) {
    if (!suite || typeof suite !== 'object') continue;

    // Legacy direct tests format
    if (Array.isArray(suite.tests)) {
      for (const legacyTest of suite.tests) {
        if (!legacyTest || typeof legacyTest !== 'object') continue;
        tests.push({
          ...legacyTest,
          status: normalizeStatus(legacyTest.status),
          duration: typeof legacyTest.duration === 'number' && Number.isFinite(legacyTest.duration) && legacyTest.duration >= 0 ? legacyTest.duration : 0,
        });
      }
    }

    // Playwright JSON reporter format: suite -> specs -> tests -> results
    if (Array.isArray(suite.specs)) {
      for (const spec of suite.specs) {
        if (!spec || typeof spec !== 'object' || !Array.isArray(spec.tests)) continue;
        for (const test of spec.tests) {
          if (!test || typeof test !== 'object' || !Array.isArray(test.results) || test.results.length === 0) continue;
          
          const results = test.results;

          // ⚡ Bolt Optimization:
          // Merged attachment normalization, status resolution, and duration calculation into a single loop.
          // Reduces CPU overhead by turning an O(3N) pass into an O(N) pass per test results array.
          let hasFailure = false;
          let totalDuration = 0;

          for (const result of results) {
            if (!result || typeof result !== 'object') continue;
            // Duration calculation
            const d = typeof result.duration === 'number' && Number.isFinite(result.duration) && result.duration >= 0 ? result.duration : 0;
            totalDuration += d;

            // Status resolution
            if (['failed', 'timedOut', 'interrupted'].includes(result.status)) {
              hasFailure = true;
            }

            // Normalize attachment bodies if they are serialized Buffers
            if (Array.isArray(result.attachments)) {
              for (const att of result.attachments) {
                if (
                  att &&
                  att.body &&
                  typeof att.body === 'object' &&
                  (att.body as any).type === 'Buffer' &&
                  Array.isArray((att.body as any).data)
                ) {
                  att.body = Buffer.from((att.body as any).data).toString('base64');
                }
              }
            }
          }

          const lastResult = results[results.length - 1];
          const lastStatus = normalizeStatus(lastResult?.status);

          let overallStatus: PlaywrightTest['status'];
          if (test.status === 'flaky' || (hasFailure && lastStatus === 'passed')) {
            overallStatus = 'flaky';
          } else if (hasFailure) {
            overallStatus = 'failed';
          } else {
            overallStatus = lastStatus;
          }

          tests.push({
            title: spec.title || 'Unnamed test',
            status: overallStatus,
            duration: totalDuration,
            error: lastResult?.error || lastResult?.errors?.[0],
            steps: lastResult?.steps,
            attachments: lastResult?.attachments || [],
            projectName: test.projectName || '',
            results: results
          });
        }
      }
    }

    // Nested suites
    if (Array.isArray(suite.suites)) {
      extractTests(suite.suites, tests);
    }
  }

  return tests;
}

export function parsePlaywright(rawJson: unknown): PlaywrightReport {
  const suites =
    rawJson && typeof rawJson === 'object' && !Array.isArray(rawJson) && Array.isArray((rawJson as Record<string, unknown>)['suites'])
      ? ((rawJson as Record<string, unknown>)['suites'] as PlaywrightSuite[])
      : [];
  const tests = extractTests(suites);

  const stats = {
    total: tests.length,
    passed: 0,
    failed: 0,
    flaky: 0,
    skipped: 0,
    duration: 0,
  };

  // ⚡ Bolt Optimization:
  // Merged 3 `.filter()` passes and 1 `.reduce()` pass into a single loop.
  // Reduces CPU overhead and eliminates multiple intermediate array allocations.
  // Expected savings: O(N) instead of O(4N) iterations over the tests array.
  for (const t of tests) {
    if (t.status === 'passed') stats.passed++;
    else if (t.status === 'failed') stats.failed++;
    else if (t.status === 'flaky') stats.flaky++;
    else if (t.status === 'skipped') stats.skipped++;
    stats.duration += (t.duration || 0);
  }

  return {
    type: 'playwright',
    stats,
    suites,
  };
}
