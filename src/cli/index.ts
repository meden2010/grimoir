#!/usr/bin/env node

import { Command } from 'commander';
import { readFileSync, mkdirSync, watch, existsSync, rmSync, realpathSync, readdirSync, statSync, promises as fsPromises } from 'fs';
import { join, basename, resolve, parse, dirname, extname, isAbsolute, sep } from 'path';
import { createServer, IncomingMessage, ServerResponse } from 'http';
import { spawn } from 'child_process';
import { parsePlaywright, PlaywrightReport, PlaywrightSuite } from '../parsers/playwright.parser';
import { parseK6, K6Report } from '../parsers/k6.parser';
import { parseLighthouse, LighthouseReport, LighthouseThresholdsConfig } from '../parsers/lighthouse.parser';
import { parseVitest, VitestReport } from '../parsers/vitest.parser';
import { generateHTML } from '../report/template';
import { truncateString } from '../utils/string.util';
import { Logger } from '../utils/logger.util';

export interface HistoricalRun {
  date: string;
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  duration: number;
  evaluatedTotal?: number;
  evaluatedPassed?: number;
  k6?: {
    p95LatencyMs: number | null;
    avgLatencyMs: number | null;
    errorRatePercent: number | null;
    throughputRps: number | null;
  };
  lighthouse?: {
    avgScore: number | null;
    worstScore: number | null;
    runCount: number;
  };
  vitest?: {
    total: number;
    passed: number;
    failed: number;
    skipped: number;
    duration: number;
  };
}

const resolveTestStatus = (isFailed: boolean, lastResultStatus: string): 'passed' | 'failed' | 'flaky' | 'skipped' => {
  if (isFailed) return 'failed';
  if (lastResultStatus === 'flaky') return 'flaky';
  if (['passed', 'expected'].includes(lastResultStatus)) return 'passed';
  return 'skipped';
};

export interface TestHistoryItem {
  date: string;
  status: 'passed' | 'failed' | 'flaky' | 'skipped';
  duration: number;
  error?: string;
}

export interface GrimoirHistoryData {
  runs: HistoricalRun[];
  tests: Record<string, TestHistoryItem[]>;
}

interface GenerateOptions {
  input: string;
  output: string;
  port: string;
  serve: boolean;
  watch: boolean;
  clean?: boolean;
  host: string;
  lighthouse?: string;
  lhThresholds?: string;
  vitest?: string;
}

export interface BuildReportOptions {
  lighthousePath?: string;
  lhThresholdsPath?: string;
  vitestPath?: string;
}

interface CleanOptions {
  output: string;
}

interface ServeOptions {
  file: string;
  port: string;
  host: string;
}

export const cleanOutput = (outputPath: string): void => {
  const resolvedPath = existsSync(outputPath) ? realpathSync(outputPath) : resolve(outputPath);
  if (resolvedPath === parse(resolvedPath).root) {
    throw new Error('Refusing to clean root directory for safety reasons.');
  }

  const historyPath = join(resolvedPath, '.grimoir-history.json');
  if (existsSync(historyPath)) {
    rmSync(historyPath, { force: true });
  }
  const dataDir = join(resolvedPath, 'data');
  if (existsSync(dataDir)) {
    rmSync(dataDir, { recursive: true, force: true });
  }
};

const isLikelyLhrObject = (value: unknown): boolean => {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    return false;
  }
  const obj = value as Record<string, unknown>;
  return (
    'lighthouseVersion' in obj ||
    'categories' in obj ||
    'audits' in obj ||
    'runtimeError' in obj
  );
};

const loadLighthouseThresholds = (thresholdsPath?: string): LighthouseThresholdsConfig | undefined => {
  if (!thresholdsPath) {
    return undefined;
  }

  if (!existsSync(thresholdsPath) || !statSync(thresholdsPath).isFile()) {
    throw new Error(`Lighthouse thresholds file not found: ${thresholdsPath}`);
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(thresholdsPath, 'utf-8'));
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid JSON in Lighthouse thresholds file (${thresholdsPath}): ${message}`);
  }

  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error(`Lighthouse thresholds file must contain a JSON object: ${thresholdsPath}`);
  }

  return parsed as LighthouseThresholdsConfig;
};

const collectLhrFromParsed = (parsed: unknown, sourcePath: string, filterMetadata: boolean): unknown[] => {
  if (Array.isArray(parsed)) {
    if (!filterMetadata) {
      return parsed;
    }
    const matched = parsed.filter(isLikelyLhrObject);
    if (matched.length === 0) {
      Logger.warn(`Skipping non-Lighthouse metadata JSON: ${sourcePath}`);
    }
    return matched;
  }

  if (filterMetadata && !isLikelyLhrObject(parsed)) {
    Logger.warn(`Skipping non-Lighthouse metadata JSON: ${sourcePath}`);
    return [];
  }

  return [parsed];
};

const discoverLighthouseInputs = (
  inputPath: string,
  explicitPath?: string
): { inputs: unknown[]; found: boolean } => {
  if (explicitPath !== undefined) {
    if (!existsSync(explicitPath)) {
      throw new Error(`Lighthouse input path not found: ${explicitPath}`);
    }

    const stats = statSync(explicitPath);
    const lhrInputs: unknown[] = [];

    if (stats.isFile()) {
      let parsed: unknown;
      try {
        parsed = JSON.parse(readFileSync(explicitPath, 'utf-8'));
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        throw new Error(`Invalid JSON in Lighthouse file (${explicitPath}): ${message}`);
      }
      lhrInputs.push(...collectLhrFromParsed(parsed, explicitPath, false));
      return { inputs: lhrInputs, found: true };
    }

    if (stats.isDirectory()) {
      const entries = readdirSync(explicitPath)
        .filter((name) => name.endsWith('.json'))
        .sort();

      for (const entry of entries) {
        const filePath = join(explicitPath, entry);
        let isFile = false;
        try {
          isFile = statSync(filePath).isFile();
        } catch {
          continue;
        }
        if (!isFile) {
          continue;
        }
        let parsed: unknown;
        try {
          parsed = JSON.parse(readFileSync(filePath, 'utf-8'));
        } catch (err) {
          const message = err instanceof Error ? err.message : String(err);
          throw new Error(`Invalid JSON in Lighthouse file (${filePath}): ${message}`);
        }
        lhrInputs.push(...collectLhrFromParsed(parsed, filePath, true));
      }
      return { inputs: lhrInputs, found: true };
    }

    throw new Error(`Lighthouse input path must be a JSON file or directory: ${explicitPath}`);
  }

  // Auto-discovery in inputPath (merged and deduplicated by resolved path)
  const discoveredFiles: string[] = [];
  const seenResolvedPaths = new Set<string>();

  const addCandidate = (candidatePath: string): void => {
    if (!existsSync(candidatePath)) {
      return;
    }
    try {
      if (!statSync(candidatePath).isFile()) {
        return;
      }
    } catch {
      return;
    }
    const resolved = resolve(candidatePath);
    if (!seenResolvedPaths.has(resolved)) {
      seenResolvedPaths.add(resolved);
      discoveredFiles.push(candidatePath);
    }
  };

  // 1. lighthouse-results.json
  addCandidate(join(inputPath, 'lighthouse-results.json'));

  // 2. Top-level lighthouse-*.json files
  if (existsSync(inputPath) && statSync(inputPath).isDirectory()) {
    const topLevelFiles = readdirSync(inputPath)
      .filter((name) => name.startsWith('lighthouse-') && name.endsWith('.json'))
      .sort();
    for (const file of topLevelFiles) {
      addCandidate(join(inputPath, file));
    }
  }

  // 3. Any *.json file inside join(inputPath, 'lighthouse')
  const lhDir = join(inputPath, 'lighthouse');
  if (existsSync(lhDir) && statSync(lhDir).isDirectory()) {
    const subFiles = readdirSync(lhDir)
      .filter((name) => name.endsWith('.json'))
      .sort();
    for (const file of subFiles) {
      addCandidate(join(lhDir, file));
    }
  }

  if (discoveredFiles.length === 0) {
    return { inputs: [], found: false };
  }

  const lhrInputs: unknown[] = [];
  for (const filePath of discoveredFiles) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(readFileSync(filePath, 'utf-8'));
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      Logger.warn(`Skipping invalid Lighthouse JSON file (${filePath}): ${message}`);
      continue;
    }
    lhrInputs.push(...collectLhrFromParsed(parsed, filePath, true));
  }

  return { inputs: lhrInputs, found: lhrInputs.length > 0 };
};

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.zip': 'application/zip',
  '.txt': 'text/plain; charset=utf-8',
};

const isPathWithinRoots = (candidatePath: string, allowedRoots: string[]): boolean => {
  let realTarget: string;
  try {
    realTarget = realpathSync(candidatePath);
  } catch {
    return false;
  }

  for (const root of allowedRoots) {
    let realRoot: string;
    try {
      realRoot = realpathSync(root);
    } catch {
      continue;
    }
    const prefix = realRoot.endsWith(sep) ? realRoot : `${realRoot}${sep}`;
    if (realTarget === realRoot || realTarget.startsWith(prefix)) {
      return true;
    }
  }
  return false;
};

export const createReportRequestHandler = (reportFilePath: string) => {
  const resolvedReport = resolve(reportFilePath);
  const baseDir = dirname(resolvedReport);

  return (req: IncomingMessage, res: ServerResponse): void => {
    const rawUrl = req.url || '/';
    const queryIdx = rawUrl.indexOf('?');
    const rawPathname = queryIdx >= 0 ? rawUrl.slice(0, queryIdx) : rawUrl;

    let decodedPathname: string;
    try {
      decodedPathname = decodeURIComponent(rawPathname);
    } catch {
      res.writeHead(400, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
      res.end('Bad Request');
      return;
    }

    const isRoot = decodedPathname === '/' || decodedPathname === '' || decodedPathname === `/${basename(resolvedReport)}`;
    const candidatePath = isRoot
      ? resolvedReport
      : resolve(baseDir, decodedPathname.replace(/^\/+/, ''));

    if (!existsSync(candidatePath)) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
      res.end('Not Found');
      return;
    }

    if (!isPathWithinRoots(candidatePath, [baseDir])) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
      res.end('Forbidden');
      return;
    }

    try {
      if (!statSync(candidatePath).isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
        res.end('Not Found');
        return;
      }
      const ext = extname(candidatePath).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';
      const content = readFileSync(candidatePath);
      res.writeHead(200, {
        'Content-Type': contentType,
        'X-Content-Type-Options': 'nosniff',
      });
      res.end(content);
    } catch {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', 'X-Content-Type-Options': 'nosniff' });
      res.end('Internal Server Error');
    }
  };
};

export const buildReport = async (
  inputPath: string,
  outputPath: string,
  clean: boolean = false,
  options?: BuildReportOptions
): Promise<string> => {
  if (clean) {
    cleanOutput(outputPath);
  }

  const playwrightPath: string = join(inputPath, 'playwright-results.json');
  let playwrightRaw: Record<string, unknown> | null = null;
  let playwrightReport: PlaywrightReport | null = null;

  if (existsSync(playwrightPath)) {
    playwrightRaw = JSON.parse(readFileSync(playwrightPath, 'utf-8')) as Record<string, unknown>;

    const dataDir = join(outputPath, 'data');
    let dataDirCreated = false;
    const allowedAttachmentRoots = [resolve(inputPath), resolve(process.cwd())];

    const processAttachments = async (suites: PlaywrightSuite[]): Promise<void> => {
      const copyPromises: Promise<void>[] = [];
      let counter = 0; // to ensure unique filenames in fast concurrent loop

      const processSuite = (suite: PlaywrightSuite) => {
        if (!suite || typeof suite !== 'object') return;
        const attachments = (suite.specs || [])
          .flatMap((spec: any) => spec?.tests || [])
          .flatMap((test: any) => test?.results || [])
          .flatMap((result: any) => result?.attachments || []);

        for (const attachment of attachments) {
          if (attachment && typeof attachment.path === 'string' && attachment.path.trim().length > 0) {
            const rawPath = attachment.path.trim();
            const candidatePath = isAbsolute(rawPath)
              ? rawPath
              : existsSync(resolve(inputPath, rawPath))
                ? resolve(inputPath, rawPath)
                : resolve(process.cwd(), rawPath);

            copyPromises.push(
              (async () => {
                try {
                  // ⚡ Bolt: Async file check and copy to avoid blocking the event loop on deep nested attachments
                  await fsPromises.access(candidatePath);
                } catch {
                  // File does not exist or cannot be accessed, ignore
                  return;
                }
                if (!isPathWithinRoots(candidatePath, allowedAttachmentRoots)) {
                  Logger.warn(`Skipping attachment outside allowed workspace/input directory: ${rawPath}`);
                  delete attachment.path;
                  return;
                }
                if (!dataDirCreated) {
                  mkdirSync(dataDir, { recursive: true });
                  dataDirCreated = true;
                }
                const fileName = `${Date.now()}-${counter++}-${basename(candidatePath)}`;
                const destPath = join(dataDir, fileName);
                await fsPromises.copyFile(candidatePath, destPath);
                attachment.path = `./data/${fileName}`;
              })()
            );
          }
        }

        if (Array.isArray(suite.suites)) {
          for (const childSuite of suite.suites) {
            processSuite(childSuite);
          }
        }
      };

      if (Array.isArray(suites)) {
        for (const suite of suites) {
          processSuite(suite);
        }
      }

      await Promise.all(copyPromises);
    };

    await processAttachments((playwrightRaw['suites'] as PlaywrightSuite[]) || []);
    playwrightReport = parsePlaywright(playwrightRaw);
  }

  const k6Path: string = join(inputPath, 'k6-results.json');
  let k6Report: K6Report | null = null;
  if (existsSync(k6Path)) {
    const k6Raw: Record<string, unknown> = JSON.parse(readFileSync(k6Path, 'utf-8')) as Record<string, unknown>;
    k6Report = parseK6(k6Raw);
  }

  const lhThresholds: LighthouseThresholdsConfig | undefined = loadLighthouseThresholds(options?.lhThresholdsPath);
  const discoveredLh = discoverLighthouseInputs(inputPath, options?.lighthousePath);
  let lighthouseReport: LighthouseReport | null = null;
  if (discoveredLh.found || options?.lighthousePath !== undefined) {
    lighthouseReport = parseLighthouse(discoveredLh.inputs, lhThresholds);
  }

  let vitestReport: VitestReport | null = null;
  if (options?.vitestPath !== undefined) {
    const resolvedVitestPath = resolve(options.vitestPath);
    if (!existsSync(resolvedVitestPath)) {
      throw new Error(`Vitest input path not found: ${resolvedVitestPath}`);
    }
    const vitestRaw: unknown = JSON.parse(readFileSync(resolvedVitestPath, 'utf-8'));
    vitestReport = parseVitest(vitestRaw);
  } else {
    const vitestPath: string = join(inputPath, 'vitest-results.json');
    if (existsSync(vitestPath)) {
      const vitestRaw: unknown = JSON.parse(readFileSync(vitestPath, 'utf-8'));
      vitestReport = parseVitest(vitestRaw);
    }
  }

  if (!playwrightReport && !k6Report && !lighthouseReport && !vitestReport) {
    throw new Error(
      `No test results found in "${inputPath}". Expected at least one of: playwright-results.json, k6-results.json, lighthouse*.json, or vitest-results.json (or pass --lighthouse / --vitest).`
    );
  }

  // --- History Management ---
  mkdirSync(outputPath, { recursive: true });
  const historyPath = join(outputPath, '.grimoir-history.json');
  let historyData: GrimoirHistoryData = { runs: [], tests: {} };
  
  if (existsSync(historyPath)) {
    try {
      // ⚡ Bolt: Use async reading to avoid blocking event loop on large histories
      const parsed = JSON.parse(await fsPromises.readFile(historyPath, 'utf-8'));
      if (Array.isArray(parsed)) {
        historyData = { runs: parsed, tests: {} };
      } else if (parsed && typeof parsed === 'object') {
        historyData = {
          runs: Array.isArray(parsed.runs) ? parsed.runs : [],
          tests: parsed.tests && typeof parsed.tests === 'object' ? parsed.tests : {}
        };
      }
    } catch {
      // Ignore parse errors, start fresh
    }
  }

  const pwStats = playwrightReport?.stats ?? { total: 0, passed: 0, failed: 0, skipped: 0, duration: 0 };
  const evaluatedTotal =
    pwStats.total +
    (vitestReport ? vitestReport.stats.total : 0) +
    (k6Report?.thresholds ? k6Report.thresholds.total : 0) +
    (lighthouseReport ? lighthouseReport.summary.totalRuns : 0);
  const evaluatedPassed =
    pwStats.passed +
    (vitestReport ? vitestReport.stats.passed : 0) +
    (k6Report?.thresholds ? k6Report.thresholds.passed : 0) +
    (lighthouseReport ? lighthouseReport.summary.passedRuns : 0);

  const currentRun: HistoricalRun = {
    date: new Date().toISOString(),
    total: pwStats.total,
    passed: pwStats.passed,
    failed: pwStats.failed,
    skipped: pwStats.skipped,
    duration: pwStats.duration,
    evaluatedTotal,
    evaluatedPassed,
    ...(k6Report ? {
      k6: {
        p95LatencyMs: k6Report.metrics.p95LatencyMs ?? null,
        avgLatencyMs: k6Report.metrics.avgLatencyMs ?? null,
        errorRatePercent: k6Report.metrics.errorRatePercent ?? null,
        throughputRps: k6Report.metrics.throughputRps ?? null,
      }
    } : {}),
    ...(lighthouseReport ? {
      lighthouse: {
        avgScore: lighthouseReport.summary.avgPerformanceScore,
        worstScore: lighthouseReport.summary.worstPerformanceScore,
        runCount: lighthouseReport.summary.totalRuns,
      }
    } : {}),
    ...(vitestReport ? {
      vitest: {
        total: vitestReport.stats.total,
        passed: vitestReport.stats.passed,
        failed: vitestReport.stats.failed,
        skipped: vitestReport.stats.skipped,
        duration: vitestReport.stats.duration,
      }
    } : {}),
  };

  historyData.runs.push(currentRun);
  if (historyData.runs.length > 20) {
    historyData.runs = historyData.runs.slice(historyData.runs.length - 20);
  }

  // Record individual test histories
  const recordTestHistory = (suites: PlaywrightSuite[], parentPath: string = '') => {
    for (const suite of suites) {
      const suitePath = parentPath ? `${parentPath} > ${suite.title}` : suite.title;
      for (const spec of suite.specs || []) {
        for (const test of spec.tests || []) {
          if (!test.results || test.results.length === 0) continue;

          const results = test.results;
          const lastResult = results[results.length - 1];

          let isFailed = false;
          let duration = 0;
          // ⚡ Bolt: Single pass for loop avoids closure allocation and multiple iterations
          for (let i = 0; i < results.length; i++) {
            const r = results[i];
            if (!isFailed) {
              const status = (r.status || '').toLowerCase();
              if (status === 'failed' || status === 'timedout' || status === 'interrupted') {
                isFailed = true;
              }
            }
            duration += r.duration || 0;
          }

          const testStatus = resolveTestStatus(isFailed, lastResult.status);

          const rawError = lastResult.error?.message || lastResult.errors?.[0]?.message || (typeof lastResult.error === 'string' ? lastResult.error : undefined);
          const errorSnippet = truncateString(rawError, 200);

          const testKey = `${suitePath} > ${spec.title}`;

          if (!historyData.tests[testKey]) {
            historyData.tests[testKey] = [];
          }

          historyData.tests[testKey].push({
            date: currentRun.date,
            status: testStatus,
            duration,
            error: errorSnippet
          });

          if (historyData.tests[testKey].length > 20) {
            historyData.tests[testKey] = historyData.tests[testKey].slice(historyData.tests[testKey].length - 20);
          }
        }
      }
      if (suite.suites) {
        recordTestHistory(suite.suites, suitePath);
      }
    }
  };

  if (playwrightRaw) {
    recordTestHistory((playwrightRaw['suites'] as PlaywrightSuite[]) || []);
  }

  // ⚡ Bolt: Use async writing to avoid blocking event loop when saving large history
  await fsPromises.writeFile(historyPath, JSON.stringify(historyData, null, 2), 'utf-8');

  const html: string = generateHTML(playwrightReport, k6Report, historyData, lighthouseReport, vitestReport);
  const tempHtmlPath = join(outputPath, `index.html.tmp.${Date.now()}`);
  await fsPromises.writeFile(tempHtmlPath, html, 'utf-8');
  await fsPromises.rename(tempHtmlPath, join(outputPath, 'index.html'));

  if (playwrightReport) {
    Logger.info(`\n✅ Playwright Results:`);
    Logger.info(`   Total:   ${playwrightReport.stats.total}`);
    Logger.info(`   Passed:  ${playwrightReport.stats.passed}`);
    Logger.info(`   Failed:  ${playwrightReport.stats.failed}`);
    if ((playwrightReport.stats.flaky ?? 0) > 0) {
      Logger.info(`   Flaky:   ${playwrightReport.stats.flaky}`);
    }
    Logger.info(`   Skipped: ${playwrightReport.stats.skipped}`);
    Logger.info(`   Duration: ${playwrightReport.stats.duration}ms`);
  }

  if (k6Report) {
    Logger.info(`\n🔮 k6 Performance (v1):`);
    Logger.info(`   P95 Latency:   ${k6Report.metrics.p95LatencyMs !== null ? `${k6Report.metrics.p95LatencyMs}ms` : 'N/A'}`);
    Logger.info(`   Error Rate:    ${k6Report.metrics.errorRatePercent !== null ? `${k6Report.metrics.errorRatePercent}%` : 'N/A'}`);
    Logger.info(`   Throughput:    ${k6Report.metrics.throughputRps !== null ? `${k6Report.metrics.throughputRps} req/s` : 'N/A'}`);
    Logger.info(`   Thresholds:    ${k6Report.thresholds.status.toUpperCase()} (${k6Report.thresholds.passed}/${k6Report.thresholds.total})`);
    if (k6Report.checks && k6Report.checks.length > 0) {
      const passedChecks = k6Report.checks.filter(c => c.status === 'passed').length;
      Logger.info(`   Checks:        ${passedChecks}/${k6Report.checks.length} passed`);
    }
    if (k6Report.customMetrics && k6Report.customMetrics.length > 0) {
      Logger.info(`   Custom Metrics: ${k6Report.customMetrics.length}`);
    }
    if (k6Report.warnings.length > 0) {
      Logger.info(`   ⚠️ Warnings:   ${k6Report.warnings.join(' | ')}`);
    }
  }

  if (lighthouseReport) {
    Logger.info(`\n⚡ Lighthouse Frontend Performance:`);
    Logger.info(`   Runs:          ${lighthouseReport.summary.totalRuns} (${lighthouseReport.summary.passedRuns} passed, ${lighthouseReport.summary.failedRuns} failed)`);
    Logger.info(`   Avg Score:     ${lighthouseReport.summary.avgPerformanceScore !== null ? `${lighthouseReport.summary.avgPerformanceScore}/100` : 'N/A'}`);
    Logger.info(`   Worst Score:   ${lighthouseReport.summary.worstPerformanceScore !== null ? `${lighthouseReport.summary.worstPerformanceScore}/100` : 'N/A'}`);
    Logger.info(`   Avg LCP:       ${lighthouseReport.summary.avgLcpMs !== null ? `${lighthouseReport.summary.avgLcpMs}ms` : 'N/A'}`);
    Logger.info(`   Avg CLS:       ${lighthouseReport.summary.avgCls !== null ? `${lighthouseReport.summary.avgCls}` : 'N/A'}`);
    if (lighthouseReport.warnings.length > 0) {
      Logger.info(`   ⚠️ Warnings:   ${lighthouseReport.warnings.join(' | ')}`);
    }
  }

  if (vitestReport) {
    Logger.info(`\n🧪 Vitest Unit Tests:`);
    Logger.info(`   Suites:  ${vitestReport.stats.suitesTotal} (${vitestReport.stats.suitesPassed} passed, ${vitestReport.stats.suitesFailed} failed)`);
    Logger.info(`   Total:   ${vitestReport.stats.total}`);
    Logger.info(`   Passed:  ${vitestReport.stats.passed}`);
    Logger.info(`   Failed:  ${vitestReport.stats.failed}`);
    Logger.info(`   Skipped: ${vitestReport.stats.skipped}`);
    Logger.info(`   Duration: ${vitestReport.stats.duration}ms`);
    if (vitestReport.warnings.length > 0) {
      Logger.info(`   ⚠️ Warnings:   ${vitestReport.warnings.join(' | ')}`);
    }
  }

  return html;
};

export const formatServerUrl = (host: string, port: number): string => {
  const displayHost = host === '0.0.0.0' ? '127.0.0.1' : host;
  const bracketed = displayHost.includes(':') && !displayHost.startsWith('[') ? `[${displayHost}]` : displayHost;
  return `http://${bracketed}:${port}`;
};

export const createProgram = (): Command => {
  const prog = new Command();

  prog
    .name('grimoir')
    .description('Unified test report tool that consolidates different types of test results into a single visual report')
    .version('0.1.0');

  prog
    .command('generate')
    .description('Generate a unified test report')
    .option('-i, --input <path>', 'Path to the folder containing test results', './test-results')
    .option('-o, --output <path>', 'Path where the report will be generated', './grimoir-report')
    .option('-p, --port <number>', 'Port to serve the report', '8080')
    .option('-H, --host <string>', 'Host to bind the server to', '127.0.0.1')
    .option('-c, --clean', 'Clean previous execution history before generating report')
    .option('--no-serve', 'Do not start the report server')
    .option('-w, --watch', 'Watch input folder and regenerate on changes')
    .option('--lighthouse <path>', 'Path to a Lighthouse JSON file or directory (overrides auto-discovery)')
    .option('--lh-thresholds <path>', 'Path to a JSON file defining custom Lighthouse performance thresholds')
    .option('--vitest <path>', 'Path to a Vitest JSON file (overrides auto-discovery)')
    .action(async (options: GenerateOptions): Promise<void> => {
      Logger.info(`📖 Grimoir - Generating report...`);

      const buildOpts: BuildReportOptions = {
        lighthousePath: options.lighthouse,
        lhThresholdsPath: options.lhThresholds,
        vitestPath: options.vitest,
      };
      await buildReport(options.input, options.output, !!options.clean, buildOpts);

      Logger.info(`\n🔮 Report saved at: ${join(options.output, 'index.html')}`);

      const isCI = process.env.CI === 'true' || process.env.CI === '1';
      if (options.serve && isCI) {
        Logger.info(`ℹ️  CI environment detected — skipping preview server.`);
        return;
      }

      // Start local server
      if (options.serve) {
        const port: number = parseInt(options.port, 10);
        const reportFile: string = join(options.output, 'index.html');
        const requestHandler = createReportRequestHandler(reportFile);

        const server = createServer(requestHandler);

        server.listen(port, options.host, () => {
          const url = formatServerUrl(options.host, port);
          Logger.info(`\n🌐 Report served at: ${url}`);

          if (options.watch) {
            Logger.info(`   👀 Watching: ${options.input}/`);
            Logger.info(`   Press Ctrl+C to stop\n`);

            let isBuilding = false;
            let pendingRebuild = false;

            const triggerRebuild = async (): Promise<void> => {
              if (isBuilding) {
                pendingRebuild = true;
                return;
              }
              isBuilding = true;
              try {
                await buildReport(options.input, options.output, false, buildOpts);
              } catch {
                Logger.info(`   ⚠️  Error regenerating, waiting for next change...`);
              } finally {
                isBuilding = false;
                if (pendingRebuild) {
                  pendingRebuild = false;
                  await triggerRebuild();
                }
              }
            };

            watch(options.input, async (_event: string, filename: string | null): Promise<void> => {
              if (filename && filename.endsWith('.json')) {
                Logger.info(`\n🔄 Change detected in ${filename} — regenerating...`);
                await triggerRebuild();
              }
            });
          } else {
            Logger.info(`   Press Ctrl+C to stop the server\n`);
          }
        });
      }
    });

  prog
    .command('serve')
    .description('Serve an existing report')
    .requiredOption('-f, --file <path>', 'Path to the report HTML file')
    .option('-p, --port <number>', 'Port to serve the report', '8080')
    .option('-H, --host <string>', 'Host to bind the server to', '127.0.0.1')
    .action((options: ServeOptions): void => {
      const targetFile = resolve(options.file);
      if (!existsSync(targetFile)) {
        throw new Error(`Report file not found: ${targetFile}`);
      }
      const port: number = parseInt(options.port, 10);

      const server = createServer(createReportRequestHandler(targetFile));

      server.listen(port, options.host, () => {
        const url = formatServerUrl(options.host, port);
        Logger.info(`🌐 Serving report from: ${options.file}`);
        Logger.info(`   Report available at: ${url}`);
        Logger.info(`   Press Ctrl+C to stop the server\n`);
      });
    });

  prog
    .command('open')
    .description('Open an existing report in your default browser')
    .option('-f, --file <path>', 'Path to the report HTML file', './output/index.html')
    .action((options: { file: string }): void => {
      const targetPath = resolve(options.file);
      if (!existsSync(targetPath)) {
        Logger.error(`❌ Report file not found: ${targetPath}`);
        process.exitCode = 1;
        return;
      }

      const platform = process.platform;
      const command = platform === 'darwin' ? 'open' : platform === 'win32' ? 'powershell.exe' : 'xdg-open';
      const args =
        platform === 'win32'
          ? ['-NoProfile', '-Command', 'Start-Process -FilePath $env:GRIMOIR_OPEN_TARGET']
          : [targetPath];

      const child = spawn(command, args, {
        detached: true,
        stdio: 'ignore',
        env: platform === 'win32' ? { ...process.env, GRIMOIR_OPEN_TARGET: targetPath } : process.env,
      });
      child.on('error', (err: Error) => {
        Logger.error(`❌ Failed to open report: ${err.message}`);
        process.exitCode = 1;
      });
      child.on('spawn', () => {
        child.unref();
        Logger.info(`🔮 Opening report: ${targetPath}`);
      });
    });

  prog
    .command('clean')
    .description('Clean previous report and execution history')
    .requiredOption('-o, --output <path>', 'Path to the report output folder to clean')
    .action((options: CleanOptions): void => {
      Logger.info(`🧹 Grimoir - Cleaning report history and output...`);
      cleanOutput(options.output);
      const indexPath = join(options.output, 'index.html');
      if (existsSync(indexPath)) {
        rmSync(indexPath, { force: true });
      }
      Logger.info(`✨ Output folder ${options.output} cleaned successfully.`);
    });

  return prog;
};

export const program = createProgram();

if (require.main === module) {
  program.parseAsync().catch((err: unknown) => {
    Logger.error('Execution error:', err);
    process.exit(1);
  });
}
