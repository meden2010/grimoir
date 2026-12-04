import { describe, test, expect, beforeEach, afterEach, mock, spyOn } from 'bun:test';
import { existsSync, mkdirSync, rmSync, writeFileSync, readFileSync, copyFileSync } from 'fs';
import { join } from 'path';
import * as http from 'http';
import { program, buildReport, createProgram, formatServerUrl, createReportRequestHandler } from '../../src/cli/index';

// We need a real file system for these tests since the functions under test
// utilize Node's fs heavily and interact with actual JSON fixture formats.
// The easiest and most robust way to test this logic without mocking
// 20+ fs functions is to prepare a temporary directory.

const FIXTURES_DIR = join(__dirname, '../fixtures/demo-output');
const LH_FIXTURES_DIR = join(__dirname, '../fixtures/lighthouse');

const MINIMAL_PLAYWRIGHT_JSON = JSON.stringify({
  suites: [
    {
      title: 'Smoke Suite',
      specs: [
        {
          title: 'loads home page',
          tests: [
            {
              results: [{ status: 'passed', duration: 120 }],
            },
          ],
        },
      ],
    },
  ],
  stats: { expected: 1, unexpected: 0, skipped: 0, flaky: 0, duration: 120 },
});

describe('CLI - index.ts', () => {
  const tempDir = join(__dirname, 'temp-cli-test-dir');

  beforeEach(() => {
    // Suppress console output during tests to avoid noise
    spyOn(console, 'log').mockImplementation(() => {});
    spyOn(console, 'warn').mockImplementation(() => {});
    spyOn(console, 'error').mockImplementation(() => {});

    if (!existsSync(tempDir)) {
      mkdirSync(tempDir, { recursive: true });
    }
  });

  afterEach(() => {
    mock.restore();
    if (existsSync(tempDir)) {
      rmSync(tempDir, { recursive: true, force: true });
    }
  });

  describe('buildReport', () => {
    test('should generate a report from valid input and clean prior data if requested', async () => {
      // Mock history with a seeded prior run
      const outputPath = join(tempDir, 'out1');
      mkdirSync(outputPath, { recursive: true });
      writeFileSync(
        join(outputPath, '.grimoir-history.json'),
        JSON.stringify({ runs: [{ date: '2020-01-01', total: 99, passed: 99, failed: 0, skipped: 0, duration: 100 }], tests: {} })
      );

      // The demo-output fixture should have playwright-results.json and k6-results.json
      // Make sure those fixtures are created before this test runs (e.g. via pre-build steps in gate)
      if (!existsSync(FIXTURES_DIR)) {
        console.warn('Skipping test as demo fixtures do not exist');
        return;
      }

      const html = await buildReport(FIXTURES_DIR, outputPath, true);

      // Verify that HTML is returned and index.html is written
      expect(typeof html).toBe('string');
      expect(html.length).toBeGreaterThan(0);
      expect(existsSync(join(outputPath, 'index.html'))).toBe(true);

      // We supplied `clean: true`, which should have cleared prior runs and created a fresh history with current run only
      const historyFile = join(outputPath, '.grimoir-history.json');
      expect(existsSync(historyFile)).toBe(true);
      const history = JSON.parse(readFileSync(historyFile, 'utf-8'));
      expect(history.runs.some((r: any) => r.total === 99)).toBe(false);
      expect(history.runs.length).toBe(1);
    });

    test('should gracefully handle empty or invalid history file during read', async () => {
      const outputPath = join(tempDir, 'out-invalid-history');
      mkdirSync(outputPath, { recursive: true });
      writeFileSync(join(outputPath, '.grimoir-history.json'), 'invalid json!!!');

      if (!existsSync(FIXTURES_DIR)) {
        return;
      }

      const html = await buildReport(FIXTURES_DIR, outputPath, false);
      expect(typeof html).toBe('string');
      expect(html.length).toBeGreaterThan(0);
      expect(existsSync(join(outputPath, 'index.html'))).toBe(true);
      
      const historyFile = join(outputPath, '.grimoir-history.json');
      expect(existsSync(historyFile)).toBe(true);
      const history = JSON.parse(readFileSync(historyFile, 'utf-8'));
      expect(Array.isArray(history.runs)).toBe(true);
      expect(history.runs.length).toBe(1);
    });
  });

  describe('program commands', () => {
    test('clean command should call cleanOutput by testing via process exit code logic', async () => {
      const outputPath = join(tempDir, 'out-clean-cmd');
      mkdirSync(outputPath, { recursive: true });
      writeFileSync(join(outputPath, 'index.html'), 'dummy html');
      writeFileSync(join(outputPath, '.grimoir-history.json'), 'dummy history');

      // Execute 'clean' command programmatically
      // We pass ['node', 'grimoir', 'clean', '-o', <path>]
      await program.parseAsync(['node', 'grimoir', 'clean', '-o', outputPath]);

      // Assert side effects of clean
      expect(existsSync(join(outputPath, 'index.html'))).toBe(false);
      expect(existsSync(join(outputPath, '.grimoir-history.json'))).toBe(false);
    });

    test('generate command should parse args correctly and create report', async () => {
      const outputPath = join(tempDir, 'out-generate-cmd');
      if (!existsSync(FIXTURES_DIR)) {
        return;
      }

      await program.parseAsync(['node', 'grimoir', 'generate', '-i', FIXTURES_DIR, '-o', outputPath, '--no-serve']);

      expect(existsSync(join(outputPath, 'index.html'))).toBe(true);
    });


    test('generate command should bind server to default host 127.0.0.1 when --host is omitted', async () => {
      const outputPath = join(tempDir, 'out-host-gen-default');
      if (!existsSync(FIXTURES_DIR)) return;

      const serverProg = createProgram();
      let listenArgs: { port: number; host: string } | undefined;
      let closed = false;

      const mockServer = {
        listen: (port: number, host: string, cb?: () => void) => {
          listenArgs = { port, host };
          if (cb) cb();
          return mockServer;
        },
        close: (cb?: () => void) => {
          closed = true;
          if (cb) cb();
          return mockServer;
        },
      };

      spyOn(http, 'createServer').mockReturnValue(mockServer as any);

      const prevCI = process.env.CI;
      delete process.env.CI;
      try {
        await serverProg.parseAsync(['node', 'grimoir', 'generate', '-i', FIXTURES_DIR, '-o', outputPath]);
      } finally {
        if (prevCI !== undefined) process.env.CI = prevCI;
      }

      expect(listenArgs).toBeDefined();
      expect(listenArgs?.host).toBe('127.0.0.1');
      expect(listenArgs?.port).toBe(8080);
      mockServer.close();
      expect(closed).toBe(true);
    });

    test('generate command should bind server to explicit host when --host is provided', async () => {
      const outputPath = join(tempDir, 'out-host-gen-custom');
      if (!existsSync(FIXTURES_DIR)) return;

      const serverProg = createProgram();
      let listenArgs: { port: number; host: string } | undefined;
      let closed = false;

      const mockServer = {
        listen: (port: number, host: string, cb?: () => void) => {
          listenArgs = { port, host };
          if (cb) cb();
          return mockServer;
        },
        close: (cb?: () => void) => {
          closed = true;
          if (cb) cb();
          return mockServer;
        },
      };

      const serverSpy = spyOn(http, 'createServer').mockReturnValue(mockServer as any);

      const prevCI = process.env.CI;
      delete process.env.CI;
      try {
        await serverProg.parseAsync(['node', 'grimoir', 'generate', '-i', FIXTURES_DIR, '-o', outputPath, '--host', '0.0.0.0']);
      } finally {
        if (prevCI !== undefined) process.env.CI = prevCI;
      }

      expect(listenArgs).toBeDefined();
      expect(listenArgs?.host).toBe('0.0.0.0');
      mockServer.close();
      expect(closed).toBe(true);
      serverSpy.mockRestore();
    });

    test('generate command should skip preview server when CI=true', async () => {
      const outputPath = join(tempDir, 'out-ci-skip-serve');
      if (!existsSync(FIXTURES_DIR)) return;

      const serverProg = createProgram();
      const createServerSpy = spyOn(http, 'createServer');
      const prevCI = process.env.CI;
      process.env.CI = 'true';
      try {
        await serverProg.parseAsync(['node', 'grimoir', 'generate', '-i', FIXTURES_DIR, '-o', outputPath]);
        expect(createServerSpy).not.toHaveBeenCalled();
      } finally {
        createServerSpy.mockRestore();
        if (prevCI === undefined) delete process.env.CI;
        else process.env.CI = prevCI;
      }
    });

    test('serve command should bind server to default host 127.0.0.1 when --host is omitted', async () => {
      const dummyFile = join(tempDir, 'dummy-default.html');
      writeFileSync(dummyFile, '<h1>Report</h1>');

      const serverProg = createProgram();
      let listenArgs: { port: number; host: string } | undefined;
      let closed = false;

      const mockServer = {
        listen: (port: number, host: string, cb?: () => void) => {
          listenArgs = { port, host };
          if (cb) cb();
          return mockServer;
        },
        close: (cb?: () => void) => {
          closed = true;
          if (cb) cb();
          return mockServer;
        },
      };

      spyOn(http, 'createServer').mockReturnValue(mockServer as any);

      await serverProg.parseAsync(['node', 'grimoir', 'serve', '-f', dummyFile]);

      expect(listenArgs).toBeDefined();
      expect(listenArgs?.host).toBe('127.0.0.1');
      expect(listenArgs?.port).toBe(8080);
      mockServer.close();
      expect(closed).toBe(true);
    });

    test('serve command should bind server to explicit host when --host is provided', async () => {
      const dummyFile = join(tempDir, 'dummy-custom.html');
      writeFileSync(dummyFile, '<h1>Report</h1>');

      const serverProg = createProgram();
      let listenArgs: { port: number; host: string } | undefined;
      let closed = false;

      const mockServer = {
        listen: (port: number, host: string, cb?: () => void) => {
          listenArgs = { port, host };
          if (cb) cb();
          return mockServer;
        },
        close: (cb?: () => void) => {
          closed = true;
          if (cb) cb();
          return mockServer;
        },
      };

      spyOn(http, 'createServer').mockReturnValue(mockServer as any);

      await serverProg.parseAsync(['node', 'grimoir', 'serve', '-f', dummyFile, '--host', '192.168.1.1']);

      expect(listenArgs).toBeDefined();
      expect(listenArgs?.host).toBe('192.168.1.1');
      mockServer.close();
      expect(closed).toBe(true);
    });
  });

  describe('formatServerUrl', () => {
    test('should format standard IPv4 host', () => {
      expect(formatServerUrl('127.0.0.1', 8080)).toBe('http://127.0.0.1:8080');
    });

    test('should report 0.0.0.0 wildcard as 127.0.0.1 for local viewing convenience', () => {
      expect(formatServerUrl('0.0.0.0', 8080)).toBe('http://127.0.0.1:8080');
    });

    test('should bracket unbracketed IPv6 host values', () => {
      expect(formatServerUrl('::1', 8080)).toBe('http://[::1]:8080');
      expect(formatServerUrl('2001:db8::1', 3000)).toBe('http://[2001:db8::1]:3000');
    });

    test('should preserve already bracketed IPv6 host values', () => {
      expect(formatServerUrl('[::1]', 8080)).toBe('http://[::1]:8080');
    });

    test('should format domain names and custom hosts', () => {
      expect(formatServerUrl('localhost', 8080)).toBe('http://localhost:8080');
      expect(formatServerUrl('192.168.1.10', 9000)).toBe('http://192.168.1.10:9000');
    });
  });

  describe('buildReport - Lighthouse integration', () => {
    const createMinimalInput = (dirName: string): string => {
      const inputDir = join(tempDir, dirName);
      mkdirSync(inputDir, { recursive: true });
      writeFileSync(join(inputDir, 'playwright-results.json'), MINIMAL_PLAYWRIGHT_JSON);
      return inputDir;
    };

    test('should auto-discover, merge, and deduplicate lighthouse-results.json, lighthouse-*.json, and lighthouse/*.json', async () => {
      const inputDir = createMinimalInput('lh-autodiscover-in');
      const outputDir = join(tempDir, 'lh-autodiscover-out');
      const lhSubDir = join(inputDir, 'lighthouse');
      mkdirSync(lhSubDir, { recursive: true });

      // 1. lighthouse-results.json (also matches lighthouse-*.json — must be deduplicated)
      copyFileSync(join(LH_FIXTURES_DIR, 'desktop-pass.json'), join(inputDir, 'lighthouse-results.json'));
      // 2. top-level lighthouse-*.json
      copyFileSync(join(LH_FIXTURES_DIR, 'mobile-poor.json'), join(inputDir, 'lighthouse-mobile.json'));
      // 3. lighthouse/*.json
      copyFileSync(join(LH_FIXTURES_DIR, 'inp-crux.json'), join(lhSubDir, 'dashboard.json'));
      // 4. invalid JSON in auto-discovered file should warn and skip without crashing
      writeFileSync(join(lhSubDir, 'broken.json'), '{not valid json');

      const html = await buildReport(inputDir, outputDir, true);

      expect(html).toContain('https://example.com/');
      expect(html).toContain('https://example.com/checkout?step=1');
      expect(html).toContain('https://example.com/dashboard');

      const history = JSON.parse(readFileSync(join(outputDir, '.grimoir-history.json'), 'utf-8'));
      expect(history.runs).toHaveLength(1);
      // 3 unique runs (not 4 — lighthouse-results.json must not be double-counted)
      // Scores: 96, 42, 82 => avg = 73.33, worst = 42
      expect(history.runs[0].lighthouse).toEqual({
        avgScore: 73.33,
        worstScore: 42,
        runCount: 3,
      });
    });

    test('should support --lighthouse override for a single file (object or array) and ignore --input Lighthouse files', async () => {
      const inputDir = createMinimalInput('lh-override-file-in');
      const outputDir = join(tempDir, 'lh-override-file-out');
      // Place a poor run in inputDir that should be ignored when --lighthouse is given
      copyFileSync(join(LH_FIXTURES_DIR, 'mobile-poor.json'), join(inputDir, 'lighthouse-results.json'));

      const desktopLhr = JSON.parse(readFileSync(join(LH_FIXTURES_DIR, 'desktop-pass.json'), 'utf-8'));
      const inpLhr = JSON.parse(readFileSync(join(LH_FIXTURES_DIR, 'inp-crux.json'), 'utf-8'));

      // Single LHR object file
      const singleFile = join(tempDir, 'custom-lh-single.json');
      writeFileSync(singleFile, JSON.stringify(desktopLhr));

      const htmlSingle = await buildReport(inputDir, outputDir, true, { lighthousePath: singleFile });
      expect(htmlSingle).toContain('https://example.com/');
      expect(htmlSingle).not.toContain('https://example.com/checkout?step=1');

      const historySingle = JSON.parse(readFileSync(join(outputDir, '.grimoir-history.json'), 'utf-8'));
      expect(historySingle.runs[0].lighthouse).toEqual({
        avgScore: 96,
        worstScore: 96,
        runCount: 1,
      });

      // Array of LHR objects in a single file
      const arrayFile = join(tempDir, 'custom-lh-array.json');
      writeFileSync(arrayFile, JSON.stringify([desktopLhr, inpLhr]));

      const outputDirArr = join(tempDir, 'lh-override-arr-out');
      const htmlArr = await buildReport(inputDir, outputDirArr, true, { lighthousePath: arrayFile });
      expect(htmlArr).toContain('https://example.com/');
      expect(htmlArr).toContain('https://example.com/dashboard');
      expect(htmlArr).not.toContain('https://example.com/checkout?step=1');

      const historyArr = JSON.parse(readFileSync(join(outputDirArr, '.grimoir-history.json'), 'utf-8'));
      expect(historyArr.runs[0].lighthouse).toEqual({
        avgScore: 89,
        worstScore: 82,
        runCount: 2,
      });
    });

    test('should support --lighthouse override for a directory and skip non-LHR metadata JSONs', async () => {
      const inputDir = createMinimalInput('lh-override-dir-in');
      const outputDir = join(tempDir, 'lh-override-dir-out');
      const lhciDir = join(tempDir, '.lighthouseci');
      mkdirSync(lhciDir, { recursive: true });

      copyFileSync(join(LH_FIXTURES_DIR, 'desktop-pass.json'), join(lhciDir, 'lhr-1.json'));
      copyFileSync(join(LH_FIXTURES_DIR, 'inp-crux.json'), join(lhciDir, 'lhr-2.json'));
      // Non-LHR Lighthouse CI metadata files that must be skipped with a warning
      writeFileSync(join(lhciDir, 'flags-0.json'), JSON.stringify({ chromeFlags: ['--headless'] }));
      writeFileSync(join(lhciDir, 'links.json'), JSON.stringify({ 'https://example.com/': 'https://lhci.example/1' }));
      writeFileSync(
        join(lhciDir, 'manifest.json'),
        JSON.stringify([{ url: 'https://example.com/', isRepresentativeRun: true }])
      );

      const html = await buildReport(inputDir, outputDir, true, { lighthousePath: lhciDir });
      expect(html).toContain('https://example.com/');
      expect(html).toContain('https://example.com/dashboard');

      const history = JSON.parse(readFileSync(join(outputDir, '.grimoir-history.json'), 'utf-8'));
      expect(history.runs[0].lighthouse).toEqual({
        avgScore: 89,
        worstScore: 82,
        runCount: 2,
      });
    });

    test('should apply custom --lh-thresholds and forward CLI flags via generate command', async () => {
      const inputDir = createMinimalInput('lh-thresholds-in');
      const outputDir = join(tempDir, 'lh-thresholds-out');
      const lhFile = join(LH_FIXTURES_DIR, 'desktop-pass.json'); // score 96
      const thresholdsFile = join(tempDir, 'lh-thresholds.json');
      // Set stricter performanceScore threshold (99) so the 96 run fails
      writeFileSync(thresholdsFile, JSON.stringify({ performanceScore: 99 }));

      const cliProg = createProgram();
      await cliProg.parseAsync([
        'node',
        'grimoir',
        'generate',
        '-i',
        inputDir,
        '-o',
        outputDir,
        '--no-serve',
        '--lighthouse',
        lhFile,
        '--lh-thresholds',
        thresholdsFile,
      ]);

      const html = readFileSync(join(outputDir, 'index.html'), 'utf-8');
      expect(html).toContain('"metric":"performanceScore","actual":96,"limit":99,"passed":false,"severity":"failed"');
      expect(html).toContain('"failedRuns":1');
    });

    test('should fail fast when explicit --lighthouse or --lh-thresholds path is missing or invalid JSON', async () => {
      const inputDir = createMinimalInput('lh-failfast-in');
      const outputDir = join(tempDir, 'lh-failfast-out');

      // Missing --lighthouse path
      await expect(
        buildReport(inputDir, outputDir, false, { lighthousePath: join(tempDir, 'does-not-exist.json') })
      ).rejects.toThrow(/not found/i);

      // Invalid JSON in explicit --lighthouse file
      const badLhFile = join(tempDir, 'bad-lh.json');
      writeFileSync(badLhFile, '{ invalid json');
      await expect(
        buildReport(inputDir, outputDir, false, { lighthousePath: badLhFile })
      ).rejects.toThrow(/Invalid JSON/i);

      // Invalid JSON inside explicit --lighthouse directory
      const badLhDir = join(tempDir, 'bad-lh-dir');
      mkdirSync(badLhDir, { recursive: true });
      writeFileSync(join(badLhDir, 'corrupt.json'), '<<<');
      await expect(
        buildReport(inputDir, outputDir, false, { lighthousePath: badLhDir })
      ).rejects.toThrow(/Invalid JSON/i);

      // Missing --lh-thresholds path
      await expect(
        buildReport(inputDir, outputDir, false, { lhThresholdsPath: join(tempDir, 'missing-thresholds.json') })
      ).rejects.toThrow(/not found/i);

      // Invalid JSON in --lh-thresholds
      const badThresholds = join(tempDir, 'bad-thresholds.json');
      writeFileSync(badThresholds, '{ nope');
      await expect(
        buildReport(inputDir, outputDir, false, { lhThresholdsPath: badThresholds })
      ).rejects.toThrow(/Invalid JSON/i);

      // Non-object JSON in --lh-thresholds (e.g. array)
      const arrayThresholds = join(tempDir, 'array-thresholds.json');
      writeFileSync(arrayThresholds, '[1, 2, 3]');
      await expect(
        buildReport(inputDir, outputDir, false, { lhThresholdsPath: arrayThresholds })
      ).rejects.toThrow(/JSON object/i);
    });

    test('should preserve backward compatibility with existing .grimoir-history.json entries without lighthouse', async () => {
      const inputDir = createMinimalInput('lh-history-in');
      const outputDir = join(tempDir, 'lh-history-out');
      mkdirSync(outputDir, { recursive: true });

      const legacyRun = {
        date: '2025-01-01T00:00:00.000Z',
        total: 10,
        passed: 10,
        failed: 0,
        skipped: 0,
        duration: 500,
      };
      writeFileSync(
        join(outputDir, '.grimoir-history.json'),
        JSON.stringify({ runs: [legacyRun], tests: {} })
      );

      // Run 1: without Lighthouse -> legacy entry preserved, new entry has no lighthouse field
      await buildReport(inputDir, outputDir, false);
      const historyAfterNoLh = JSON.parse(readFileSync(join(outputDir, '.grimoir-history.json'), 'utf-8'));
      expect(historyAfterNoLh.runs).toHaveLength(2);
      expect(historyAfterNoLh.runs[0]).toEqual(legacyRun);
      expect(historyAfterNoLh.runs[1].lighthouse).toBeUndefined();

      // Run 2: with Lighthouse -> previous entries preserved, new entry records lighthouse summary
      await buildReport(inputDir, outputDir, false, {
        lighthousePath: join(LH_FIXTURES_DIR, 'desktop-pass.json'),
      });
      const historyAfterLh = JSON.parse(readFileSync(join(outputDir, '.grimoir-history.json'), 'utf-8'));
      expect(historyAfterLh.runs).toHaveLength(3);
      expect(historyAfterLh.runs[0]).toEqual(legacyRun);
      expect(historyAfterLh.runs[1].lighthouse).toBeUndefined();
      expect(historyAfterLh.runs[2].lighthouse).toEqual({
        avgScore: 96,
        worstScore: 96,
        runCount: 1,
      });
    });
  });

  describe('buildReport - Vitest integration', () => {
    const VITEST_FIXTURES_DIR = join(__dirname, '../fixtures/vitest');

    test('should auto-discover vitest-results.json even without playwright-results.json', async () => {
      const inputDir = join(tempDir, 'vitest-only-in');
      const outputDir = join(tempDir, 'vitest-only-out');
      mkdirSync(inputDir, { recursive: true });
      copyFileSync(join(VITEST_FIXTURES_DIR, 'standard-success.json'), join(inputDir, 'vitest-results.json'));

      const html = await buildReport(inputDir, outputDir, false);
      expect(html).toContain('math.test.ts');
      expect(html).toContain('format.test.ts');
      expect(html).toContain('3/3 Unit');

      const history = JSON.parse(readFileSync(join(outputDir, '.grimoir-history.json'), 'utf-8'));
      expect(history.runs[0].vitest).toEqual({
        total: 3,
        passed: 3,
        failed: 0,
        skipped: 0,
        duration: 225,
      });
    });

    test('should support --vitest override and fail fast when path is missing', async () => {
      const inputDir = join(tempDir, 'vitest-override-in');
      mkdirSync(inputDir, { recursive: true });
      const outputDir = join(tempDir, 'vitest-override-out');
      const vitestFile = join(VITEST_FIXTURES_DIR, 'with-failures.json');

      await createProgram().parseAsync([
        'node',
        'grimoir',
        'generate',
        '-i',
        inputDir,
        '-o',
        outputDir,
        '--no-serve',
        '--vitest',
        vitestFile,
      ]);

      const html = readFileSync(join(outputDir, 'index.html'), 'utf-8');
      expect(html).toContain('token.test.ts');
      expect(html).toContain('broken-import.test.ts');
      expect(html).toContain('data-failure-type="Unit"');

      await expect(
        buildReport(inputDir, outputDir, false, { vitestPath: join(tempDir, 'missing-vitest.json') })
      ).rejects.toThrow(/not found/i);
    });

    test('should fail fast when no test results from any engine exist in --input', async () => {
      const emptyInputDir = join(tempDir, 'completely-empty-in');
      const outputDir = join(tempDir, 'completely-empty-out');
      mkdirSync(emptyInputDir, { recursive: true });

      await expect(buildReport(emptyInputDir, outputDir, false)).rejects.toThrow(/No test results found/i);
    });
  });

  describe('P0 Hardening - Static Server & Attachment Scoping', () => {
    test('createReportRequestHandler serves index.html, serves /data/* assets with MIME types, and blocks traversal', () => {
      const reportDir = join(tempDir, 'serve-hardening');
      const dataDir = join(reportDir, 'data');
      mkdirSync(dataDir, { recursive: true });
      const reportFile = join(reportDir, 'index.html');
      writeFileSync(reportFile, '<html>ok</html>');
      writeFileSync(join(dataDir, 'shot.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));

      const handler = createReportRequestHandler(reportFile);

      const invoke = (url: string) => {
        let status = 0;
        let headers: Record<string, string> = {};
        let body: Buffer | string = '';
        const res = {
          writeHead: (code: number, hdrs: Record<string, string>) => {
            status = code;
            headers = hdrs;
          },
          end: (chunk: Buffer | string) => {
            body = chunk;
          },
        } as unknown as http.ServerResponse;
        handler({ url } as http.IncomingMessage, res);
        return { status, headers, body };
      };

      const rootRes = invoke('/');
      expect(rootRes.status).toBe(200);
      expect(rootRes.headers['Content-Type']).toContain('text/html');
      expect(rootRes.headers['X-Content-Type-Options']).toBe('nosniff');

      const imgRes = invoke('/data/shot.png');
      expect(imgRes.status).toBe(200);
      expect(imgRes.headers['Content-Type']).toBe('image/png');
      expect(Buffer.isBuffer(imgRes.body)).toBe(true);

      const traversalRes = invoke('/../package.json');
      expect([403, 404]).toContain(traversalRes.status);

      const missingRes = invoke('/data/does-not-exist.png');
      expect(missingRes.status).toBe(404);
    });

    test('buildReport skips attachments outside allowed workspace/input directories', async () => {
      const inputDir = join(tempDir, 'att-scope-in');
      const outputDir = join(tempDir, 'att-scope-out');
      mkdirSync(inputDir, { recursive: true });
      writeFileSync(join(inputDir, 'ok.png'), Buffer.from([1, 2, 3]));

      const pwJson = {
        suites: [
          {
            title: 'Attachment Scope Suite',
            specs: [
              {
                title: 'Checks attachment scope',
                ok: true,
                tests: [
                  {
                    results: [
                      {
                        status: 'passed',
                        duration: 10,
                        attachments: [
                          { name: 'inside', contentType: 'image/png', path: 'ok.png' },
                          { name: 'outside', contentType: 'text/plain', path: '/etc/hosts' },
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      };
      writeFileSync(join(inputDir, 'playwright-results.json'), JSON.stringify(pwJson));

      const html = await buildReport(inputDir, outputDir, false);
      expect(html).toContain('./data/');
      expect(html).not.toContain('/etc/hosts');
      expect(existsSync(join(outputDir, 'data'))).toBe(true);
      const copiedFiles = require('fs').readdirSync(join(outputDir, 'data')) as string[];
      expect(copiedFiles).toHaveLength(1);
      expect(copiedFiles[0]).toContain('ok.png');
    });
  });
});
