import { LighthouseReport } from '../parsers/lighthouse.parser';
import { VitestReport } from '../parsers/vitest.parser';
import { escapeHtml } from './html.util';

export interface ExecutionBreakdownItem {
  label: string;
  count: number;
}

function formatSummaryDuration(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '0ms';
  if (ms >= 60000) {
    const mins = Math.floor(ms / 60000);
    const secs = Math.floor((ms % 60000) / 1000);
    return `${mins}.${secs.toString().padStart(2, '0')}m`;
  }
  if (ms >= 1000) {
    return `${parseFloat((ms / 1000).toFixed(1))}s`;
  }
  return `${Math.round(ms)}ms`;
}

/**
 * Renders the dynamic pillar breakdown strip inside the "Total Execution Units" Overview card.
 */
export function renderExecutionBreakdown(items: ExecutionBreakdownItem[]): string {
  const active = items.filter((item) => item.count > 0);
  const toRender = active.length > 0 ? active : items.slice(0, 2);

  return toRender
    .map((item, idx) => {
      const divider = idx > 0
        ? '<div class="h-3 w-px bg-outline-variant" aria-hidden="true"></div>'
        : '';
      return `${divider}<div><span class="font-mono text-on-surface text-sm font-semibold tabular-nums">${item.count}</span><span class="font-body-md text-on-surface-variant text-xs ml-1">${escapeHtml(item.label)}</span></div>`;
    })
    .join('');
}

/**
 * Renders the collapsible "Unit Summary" section for Overview when Vitest results are present.
 */
export function renderUnitSummarySection(vitest: VitestReport | null): string {
  if (!vitest || (vitest.stats.total === 0 && vitest.warnings.length === 0)) {
    return '';
  }

  const { stats } = vitest;
  const failRate = stats.total > 0 ? Math.round((stats.failed / stats.total) * 100) : 0;
  const avgDuration = stats.total > 0 ? formatSummaryDuration(Math.round(stats.duration / stats.total)) : '0ms';
  const passRateColor = stats.failed > 0 ? 'text-amber-400' : 'text-emerald-400';

  return `
        <!-- Unit Tests Summary KPIs -->
        <section
          class="flex flex-col gap-3 collapsible-section animate-fade-in-up delay-500"
          data-expanded="true"
        >
          <div
            class="flex items-center justify-between gap-3 border-b border-outline-variant pb-2"
          >
            <h2
              class="font-display text-2xl font-bold text-on-surface tracking-wider uppercase flex-1"
            >
              <button
                type="button"
                aria-expanded="true"
                class="collapsible-header w-full text-left cursor-pointer select-none flex items-center justify-between hover:text-primary transition-colors py-1"
              >
                <span class="flex items-center gap-2">
                  <span
                    class="material-symbols-outlined text-purple-400 text-lg"
                    aria-hidden="true"
                    >science</span
                  >
                  <span>Unit Summary</span>
                </span>
                <span
                  class="material-symbols-outlined toggle-icon text-xl transition-transform"
                  aria-hidden="true"
                  >expand_more</span
                >
              </button>
            </h2>
            <button
              type="button"
              data-goto-tab="unit"
              class="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-outline-variant/60 bg-surface-container-low hover:border-primary/50 hover:text-primary-container text-on-surface-variant text-xs font-label-caps uppercase tracking-wider transition-colors"
            >
              <span>Open Tab</span>
              <span class="material-symbols-outlined text-sm" aria-hidden="true">arrow_forward</span>
            </button>
          </div>
          <div
            class="collapsible-content grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-gutter items-stretch pt-1"
          >
            <div
              class="bg-surface-container-lowest border border-outline-variant rounded-xl p-gutter flex flex-col h-full card-hover"
            >
              <div class="flex items-center justify-between">
                <span class="font-label-caps text-on-surface-variant text-xs uppercase">Total Unit Tests</span>
                <span class="material-symbols-outlined text-purple-400 text-lg" aria-hidden="true">science</span>
              </div>
              <p class="font-display text-headline-lg text-on-surface tabular-nums mt-2 counter" data-target="${stats.total}">0</p>
              <p class="font-mono text-on-surface-variant text-xs mt-auto pt-2">
                ${stats.passed} passed · ${stats.failed} failed · ${stats.skipped} skipped
              </p>
            </div>
            <div
              class="bg-surface-container-lowest border border-outline-variant rounded-xl p-gutter flex flex-col h-full card-hover"
            >
              <div class="flex items-center justify-between">
                <span class="font-label-caps text-on-surface-variant text-xs uppercase">Pass Rate</span>
                <span class="material-symbols-outlined ${passRateColor} text-lg" aria-hidden="true">check_circle</span>
              </div>
              <p class="font-display text-headline-lg ${passRateColor} tabular-nums mt-2">
                <span class="counter" data-target="${stats.successRate}">0</span>%
              </p>
              <p class="font-mono text-on-surface-variant text-xs mt-auto pt-2">
                ${stats.suitesPassed}/${stats.suitesTotal} suites passed
              </p>
            </div>
            <div
              class="bg-surface-container-lowest border border-outline-variant rounded-xl p-gutter flex flex-col h-full card-hover"
            >
              <div class="flex items-center justify-between">
                <span class="font-label-caps text-on-surface-variant text-xs uppercase">Failed &amp; Skipped</span>
                <span class="material-symbols-outlined text-error text-lg" aria-hidden="true">error</span>
              </div>
              <p class="font-display text-headline-lg text-error tabular-nums mt-2">
                <span class="counter" data-target="${stats.failed}">0</span>
              </p>
              <p class="font-mono text-on-surface-variant text-xs mt-auto pt-2">
                ${failRate}% failed · ${stats.skipped} skipped
              </p>
            </div>
            <div
              class="bg-surface-container-lowest border border-outline-variant rounded-xl p-gutter flex flex-col h-full card-hover"
            >
              <div class="flex items-center justify-between">
                <span class="font-label-caps text-on-surface-variant text-xs uppercase">Duration</span>
                <span class="material-symbols-outlined text-secondary-container text-lg" aria-hidden="true">timer</span>
              </div>
              <p class="font-display text-headline-lg text-on-surface tabular-nums mt-2">
                <span class="counter" data-target="${Math.round(stats.duration)}" data-is-duration="true">0</span>
              </p>
              <p class="font-mono text-on-surface-variant text-xs mt-auto pt-2">
                Avg ${escapeHtml(avgDuration)} / test · ${stats.suitesTotal} suite${stats.suitesTotal === 1 ? '' : 's'}
              </p>
            </div>
          </div>
        </section>`;
}

/**
 * Renders the "Lighthouse · Frontend Web Vitals" sub-block inside Overview's Performance Summary.
 */
export function renderLighthouseOverviewSubblock(lighthouse: LighthouseReport | null): string {
  if (!lighthouse || (lighthouse.runs.length === 0 && lighthouse.warnings.length === 0)) {
    return '';
  }

  const { summary } = lighthouse;
  const avgScore = summary.avgPerformanceScore;
  const worstScore = summary.worstPerformanceScore;
  const scoreColor =
    avgScore === null
      ? 'text-on-surface-variant'
      : avgScore >= 90
        ? 'text-emerald-400'
        : avgScore >= 50
          ? 'text-amber-400'
          : 'text-error';

  const lcpDisplay = summary.avgLcpMs !== null ? `${Math.round(summary.avgLcpMs)} ms` : 'N/A';
  const clsDisplay = summary.avgCls !== null ? String(summary.avgCls) : 'N/A';
  const scoreDisplay = avgScore !== null ? `${avgScore}` : 'N/A';
  const worstDisplay = worstScore !== null ? `Worst: ${worstScore}/100` : 'No valid score';

  return `
          <div class="flex flex-col gap-2.5 pt-2">
            <div class="flex items-center justify-between gap-2">
              <div class="flex items-center gap-2">
                <span class="inline-block w-2 h-2 rounded-full bg-secondary-container" aria-hidden="true"></span>
                <span class="font-label-caps text-xs uppercase tracking-wider text-on-surface-variant font-semibold">
                  Lighthouse · Frontend Web Vitals
                </span>
              </div>
              <button
                type="button"
                data-goto-tab="perf"
                data-goto-subtab="lighthouse"
                class="inline-flex items-center gap-1 px-2 py-0.5 rounded border border-outline-variant/50 bg-surface-container-low hover:border-secondary/60 hover:text-secondary-container text-on-surface-variant text-[11px] font-mono transition-colors"
              >
                <span>Open Lighthouse</span>
                <span class="material-symbols-outlined text-xs" aria-hidden="true">arrow_forward</span>
              </button>
            </div>
            <div class="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-gutter items-stretch">
              <div class="bg-surface-container-lowest border border-outline-variant rounded-xl p-gutter flex flex-col h-full card-hover">
                <div class="flex items-center justify-between">
                  <span class="font-label-caps text-on-surface-variant text-xs uppercase">Avg Score</span>
                  <span class="material-symbols-outlined ${scoreColor} text-lg" aria-hidden="true">speed</span>
                </div>
                <p class="font-display text-headline-lg ${scoreColor} tabular-nums mt-2">
                  ${avgScore !== null ? `<span class="counter" data-target="${avgScore}">0</span><span class="text-base text-outline font-normal">/100</span>` : escapeHtml(scoreDisplay)}
                </p>
                <p class="font-mono text-on-surface-variant text-xs mt-auto pt-2">${escapeHtml(worstDisplay)}</p>
              </div>
              <div class="bg-surface-container-lowest border border-outline-variant rounded-xl p-gutter flex flex-col h-full card-hover">
                <div class="flex items-center justify-between">
                  <span class="font-label-caps text-on-surface-variant text-xs uppercase">Audited Runs</span>
                  <span class="material-symbols-outlined text-secondary-container text-lg" aria-hidden="true">web</span>
                </div>
                <p class="font-display text-headline-lg text-on-surface tabular-nums mt-2 counter" data-target="${summary.totalRuns}">0</p>
                <p class="font-mono text-on-surface-variant text-xs mt-auto pt-2">
                  ${summary.passedRuns} passed · ${summary.failedRuns} failed
                </p>
              </div>
              <div class="bg-surface-container-lowest border border-outline-variant rounded-xl p-gutter flex flex-col h-full card-hover">
                <div class="flex items-center justify-between">
                  <span class="font-label-caps text-on-surface-variant text-xs uppercase">Avg LCP</span>
                  <span class="material-symbols-outlined text-secondary-container text-lg" aria-hidden="true">timer</span>
                </div>
                <p class="font-display text-headline-lg text-on-surface tabular-nums mt-2">${escapeHtml(lcpDisplay)}</p>
                <p class="font-body-md text-on-surface-variant text-xs mt-auto pt-2">Largest Contentful Paint</p>
              </div>
              <div class="bg-surface-container-lowest border border-outline-variant rounded-xl p-gutter flex flex-col h-full card-hover">
                <div class="flex items-center justify-between">
                  <span class="font-label-caps text-on-surface-variant text-xs uppercase">Avg CLS</span>
                  <span class="material-symbols-outlined text-secondary-container text-lg" aria-hidden="true">view_quilt</span>
                </div>
                <p class="font-display text-headline-lg text-on-surface tabular-nums mt-2">${escapeHtml(clsDisplay)}</p>
                <p class="font-body-md text-on-surface-variant text-xs mt-auto pt-2">Cumulative Layout Shift</p>
              </div>
            </div>
          </div>`;
}
