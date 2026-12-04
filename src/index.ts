import GrimoirReporter, { GrimoirTestStep } from './reporter';
import { buildReport, cleanOutput, BuildReportOptions, HistoricalRun, GrimoirHistoryData } from './cli';
import { generateHTML, buildFailures, Failure } from './report/template';
import { parsePlaywright, normalizeStatus, PlaywrightReport, PlaywrightSuite, PlaywrightTest } from './parsers/playwright.parser';
import { parseK6, K6Report } from './parsers/k6.parser';
import { parseLighthouse, LighthouseReport, LighthouseThresholdsConfig } from './parsers/lighthouse.parser';
import { parseVitest, normalizeVitestStatus, VitestReport, VitestSuite, VitestTest } from './parsers/vitest.parser';

export default GrimoirReporter;
export {
  GrimoirReporter,
  GrimoirTestStep,
  buildReport,
  cleanOutput,
  generateHTML,
  buildFailures,
  parsePlaywright,
  normalizeStatus,
  parseK6,
  parseLighthouse,
  parseVitest,
  normalizeVitestStatus,
};
export type {
  BuildReportOptions,
  HistoricalRun,
  GrimoirHistoryData,
  Failure,
  PlaywrightReport,
  PlaywrightSuite,
  PlaywrightTest,
  K6Report,
  LighthouseReport,
  LighthouseThresholdsConfig,
  VitestReport,
  VitestSuite,
  VitestTest,
};
