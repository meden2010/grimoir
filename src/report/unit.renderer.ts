import { VitestReport, VitestSuite, VitestTest } from '../parsers/vitest.parser';
import { escapeHtml } from './html.util';

function formatUnitDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0ms';
  if (ms >= 60000) {
    const mins = Math.floor(ms / 60000);
    const secs = ((ms % 60000) / 1000).toFixed(1);
    return `${mins}m ${secs}s`;
  }
  if (ms >= 1000) {
    return `${(ms / 1000).toFixed(2)}s`;
  }
  return `${Math.round(ms * 100) / 100}ms`;
}

function getStatusBadge(status: VitestTest['status'] | VitestSuite['status']): string {
  switch (status) {
    case 'passed':
      return '<span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-emerald-500/15 text-emerald-400 border border-emerald-500/30"><span class="w-1.5 h-1.5 rounded-full bg-emerald-400" aria-hidden="true"></span>Passed</span>';
    case 'failed':
      return '<span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-error/15 text-error border border-error/30"><span class="w-1.5 h-1.5 rounded-full bg-error" aria-hidden="true"></span>Failed</span>';
    case 'flaky':
      return '<span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-amber-500/15 text-amber-400 border border-amber-500/30"><span class="w-1.5 h-1.5 rounded-full bg-amber-400" aria-hidden="true"></span>Flaky</span>';
    default:
      return '<span class="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-bold uppercase tracking-wider bg-surface-container text-outline border border-outline-variant/50"><span class="w-1.5 h-1.5 rounded-full bg-outline" aria-hidden="true"></span>Skipped</span>';
  }
}

function renderTestRow(test: VitestTest): string {
  const scope = test.ancestorTitles.length > 0 ? `${escapeHtml(test.ancestorTitles.join(' › '))} › ` : '';
  const errorBlock = test.error
    ? `<div class="mt-2 rounded-lg bg-error/10 border border-error/25 p-2.5">
        <div class="font-mono text-xs text-error font-semibold">${escapeHtml(test.error.message || 'Assertion failed')}</div>
        ${test.error.stack ? `<pre class="mt-1.5 font-mono text-[11px] text-on-surface-variant whitespace-pre-wrap overflow-x-auto custom-scrollbar leading-relaxed">${escapeHtml(test.error.stack)}</pre>` : ''}
      </div>`
    : '';

  return `
    <div class="py-2.5 px-3 rounded-lg bg-surface-container-low/60 border border-outline-variant/40 flex flex-col gap-1">
      <div class="flex flex-wrap items-center justify-between gap-2">
        <div class="flex items-center gap-2.5 min-w-0">
          ${getStatusBadge(test.status)}
          <span class="text-sm text-on-surface font-medium break-words">
            <span class="text-outline text-xs font-mono">${scope}</span>${escapeHtml(test.title)}
          </span>
        </div>
        <span class="font-mono text-xs text-on-surface-variant tabular-nums shrink-0">${formatUnitDuration(test.duration)}</span>
      </div>
      ${errorBlock}
    </div>
  `;
}

function renderSuiteCard(suite: VitestSuite): string {
  const isOpen = suite.status === 'failed' ? 'open' : '';
  const borderAccent = suite.status === 'failed'
    ? 'border-error/40'
    : suite.status === 'passed'
      ? 'border-outline-variant'
      : 'border-outline-variant/50';

  const suiteMessageBlock = suite.message && suite.tests.length === 0
    ? `<div class="mb-2 rounded-lg bg-error/10 border border-error/25 p-3 font-mono text-xs text-error whitespace-pre-wrap">${escapeHtml(suite.message)}</div>`
    : '';

  const testsHtml = suite.tests.map(renderTestRow).join('');

  return `
    <details ${isOpen} class="bg-surface-container-lowest border ${borderAccent} rounded-xl overflow-hidden card-hover tab-anim-item">
      <summary class="p-4 cursor-pointer select-none flex flex-wrap items-center justify-between gap-3 hover:bg-surface-container-low/50 transition-colors">
        <div class="flex items-center gap-3 min-w-0">
          ${getStatusBadge(suite.status)}
          <div class="min-w-0">
            <div class="font-display font-semibold text-sm text-on-surface truncate">${escapeHtml(suite.name)}</div>
            <div class="font-mono text-[11px] text-outline truncate" title="${escapeHtml(suite.file)}">${escapeHtml(suite.file)}</div>
          </div>
        </div>
        <div class="flex items-center gap-4 shrink-0 font-mono text-xs text-on-surface-variant tabular-nums">
          <span>${suite.tests.length} test${suite.tests.length === 1 ? '' : 's'}</span>
          <span>${formatUnitDuration(suite.duration)}</span>
          <span class="material-symbols-outlined text-base text-outline">expand_more</span>
        </div>
      </summary>
      <div class="px-4 pb-4 pt-1 flex flex-col gap-2 border-t border-outline-variant/30">
        ${suiteMessageBlock}
        ${testsHtml}
      </div>
    </details>
  `;
}

/**
 * Renders the Unit Tests (Vitest) tab panel HTML with Arcane Dark styling.
 */
export function renderUnitSection(vitest: VitestReport | null): string {
  if (!vitest || (vitest.suites.length === 0 && vitest.warnings.length === 0)) {
    return `
      <div class="bg-surface-container-lowest border border-outline-variant rounded-xl p-8 text-center">
        <span class="material-symbols-outlined text-3xl text-outline mb-2">science</span>
        <h3 class="font-display text-base text-on-surface uppercase tracking-wider">No Unit Test Results</h3>
        <p class="font-body-md text-sm text-on-surface-variant mt-1">Provide a <code class="font-mono text-xs">vitest-results.json</code> file or pass <code class="font-mono text-xs">--vitest</code> to inspect unit tests.</p>
      </div>
    `;
  }

  const warningsHtml = vitest.warnings.length > 0
    ? `
      <div class="bg-amber-950/20 border border-amber-500/40 rounded-xl p-4 flex items-start gap-3 tab-anim-item">
        <span class="material-symbols-outlined text-amber-400 shrink-0">warning</span>
        <div class="flex flex-col gap-1">
          <div class="font-label-caps text-xs uppercase tracking-wider text-amber-300 font-semibold">Vitest Ingestion Warnings</div>
          <ul class="list-disc list-inside text-xs text-amber-200/90 font-mono">
            ${vitest.warnings.map((w) => `<li>${escapeHtml(w)}</li>`).join('')}
          </ul>
        </div>
      </div>
    `
    : '';

  const { stats } = vitest;
  const passRateColor = stats.failed > 0 ? 'text-error' : 'text-emerald-400';

  return `
    ${warningsHtml}
    <div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
      <div class="bg-surface-container-lowest border border-outline-variant rounded-lg p-3 text-center card-hover tab-anim-item">
        <div class="font-label-caps text-[11px] uppercase tracking-wider text-on-surface-variant">Total Tests</div>
        <div class="font-mono text-xl font-bold text-on-surface mt-1 tabular-nums">${stats.total}</div>
      </div>
      <div class="bg-surface-container-lowest border border-outline-variant rounded-lg p-3 text-center card-hover tab-anim-item">
        <div class="font-label-caps text-[11px] uppercase tracking-wider text-on-surface-variant">Passed</div>
        <div class="font-mono text-xl font-bold text-emerald-400 mt-1 tabular-nums">${stats.passed}</div>
      </div>
      <div class="bg-surface-container-lowest border border-outline-variant rounded-lg p-3 text-center card-hover tab-anim-item">
        <div class="font-label-caps text-[11px] uppercase tracking-wider text-on-surface-variant">Failed</div>
        <div class="font-mono text-xl font-bold text-error mt-1 tabular-nums">${stats.failed}</div>
      </div>
      <div class="bg-surface-container-lowest border border-outline-variant rounded-lg p-3 text-center card-hover tab-anim-item">
        <div class="font-label-caps text-[11px] uppercase tracking-wider text-on-surface-variant">Skipped</div>
        <div class="font-mono text-xl font-bold text-outline mt-1 tabular-nums">${stats.skipped}</div>
      </div>
      <div class="bg-surface-container-lowest border border-outline-variant rounded-lg p-3 text-center card-hover tab-anim-item">
        <div class="font-label-caps text-[11px] uppercase tracking-wider text-on-surface-variant">Pass Rate</div>
        <div class="font-mono text-xl font-bold ${passRateColor} mt-1 tabular-nums">${stats.successRate}%</div>
      </div>
      <div class="bg-surface-container-lowest border border-outline-variant rounded-lg p-3 text-center card-hover tab-anim-item">
        <div class="font-label-caps text-[11px] uppercase tracking-wider text-on-surface-variant">Duration</div>
        <div class="font-mono text-xl font-bold text-primary-container mt-1 tabular-nums">${formatUnitDuration(stats.duration)}</div>
      </div>
    </div>

    <div class="flex flex-col gap-3">
      <div class="flex items-center justify-between">
        <h3 class="font-display font-semibold text-sm uppercase tracking-wider text-primary-container">
          Test Suites (${stats.suitesTotal})
        </h3>
        <span class="font-mono text-xs text-on-surface-variant">
          ${stats.suitesPassed} passed · ${stats.suitesFailed} failed
        </span>
      </div>
      ${vitest.suites.map(renderSuiteCard).join('')}
    </div>
  `;
}
