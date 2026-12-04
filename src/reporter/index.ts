import { Reporter, TestCase, TestResult, TestStep, FullConfig, Suite } from '@playwright/test/reporter';
import fs from 'fs';
import path from 'path';

export interface GrimoirTestStep {
  title: string;
  category: string;
  duration: number;
  startTime: string;
  error?: string;
  steps: GrimoirTestStep[];
}

export default class GrimoirReporter implements Reporter {
  private suites: any[] = [];
  private outputFile: string;

  constructor(options: { outputFile?: string } = {}) {
    this.outputFile = options.outputFile || 'test-results/playwright-results.json';
  }

  onBegin(config: FullConfig, suite: Suite) {
    this.suites = [];
  }

  private extractErrorMessage(error: TestStep['error']): string | undefined {
    if (!error) return undefined;
    return typeof error === 'string' ? error : error.message;
  }

  private processStep(step: TestStep): GrimoirTestStep {
    const errorMsg = this.extractErrorMessage(step.error);
    return {
      title: step.title,
      category: step.category,
      duration: step.duration,
      startTime: step.startTime.toISOString(),
      error: errorMsg,
      steps: step.steps.map(s => this.processStep(s))
    };
  }

  private resolveSuiteTitle(test: TestCase, projectTitle: string): string {
    if (typeof test.titlePath === 'function') {
      const parts = test
        .titlePath()
        .filter((part, idx, arr) => {
          if (!part) return false;
          if (idx === arr.length - 1 && part === test.title) return false;
          if (projectTitle && part === projectTitle) return false;
          return true;
        });
      if (parts.length > 0) {
        return parts.join(' > ');
      }
    }
    return test.parent?.title || 'Root';
  }

  onTestEnd(test: TestCase, result: TestResult) {
    const projectTitle = test.parent?.project()?.name || '';
    const suiteTitle = this.resolveSuiteTitle(test, projectTitle);
    const suitePath = projectTitle ? `[${projectTitle}] ${suiteTitle}` : suiteTitle;
    const file = test.location?.file || '';

    let suite = this.suites.find(s => s.title === suitePath && (s.file || '') === file);
    if (!suite) {
      suite = {
        title: suitePath,
        file,
        line: test.location?.line,
        column: test.location?.column,
        specs: []
      };
      this.suites.push(suite);
    }

    let spec = suite.specs.find((s: any) => s.title === test.title && (s.id === test.id || !s.id));
    if (!spec) {
      spec = {
        title: test.title,
        id: test.id,
        ok: result.status === 'passed' || result.status === 'skipped',
        tags: test.tags || [],
        tests: [{
          timeout: test.timeout,
          annotations: test.annotations,
          expectedStatus: test.expectedStatus,
          status: result.status === 'passed' ? 'expected' : result.status === 'skipped' ? 'skipped' : 'unexpected',
          projectId: projectTitle,
          projectName: projectTitle,
          results: []
        }]
      };
      suite.specs.push(spec);
    }

    const testResultObj = {
      workerIndex: result.workerIndex,
      status: result.status,
      duration: result.duration,
      error: result.error,
      errors: result.errors,
      stdout: result.stdout,
      stderr: result.stderr,
      retry: result.retry,
      startTime: result.startTime.toISOString(),
      attachments: result.attachments,
      steps: result.steps.map(s => this.processStep(s))
    };

    const resultsArr = spec.tests[0].results;
    resultsArr.push(testResultObj);

    const isLastOk = result.status === 'passed' || result.status === 'skipped';
    const hadPriorFailure = resultsArr.some((r: any) =>
      ['failed', 'timedOut', 'interrupted'].includes(r.status)
    );
    spec.ok = isLastOk;
    if (result.status === 'passed' && hadPriorFailure) {
      spec.tests[0].status = 'flaky';
    } else if (result.status === 'passed') {
      spec.tests[0].status = 'expected';
    } else if (result.status === 'skipped') {
      spec.tests[0].status = 'skipped';
    } else {
      spec.tests[0].status = 'unexpected';
    }
  }

  onEnd() {
    const outputDir = path.dirname(this.outputFile);
    if (outputDir && !fs.existsSync(outputDir)) {
      fs.mkdirSync(outputDir, { recursive: true });
    }

    const report = {
      config: {},
      suites: this.suites,
      errors: []
    };

    fs.writeFileSync(this.outputFile, JSON.stringify(report, null, 2));
    console.log(`\n🔮 Grimoir Reporter: Results written to ${this.outputFile}`);
  }
}
