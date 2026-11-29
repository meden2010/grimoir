import {
  LighthouseReport,
  LighthouseRun,
  LighthouseThresholdMetric,
  LighthouseThresholdResult,
} from '../parsers/lighthouse.parser';
import { escapeHtml, generateTableWrapper } from './html.util';

type MetricTier = 'good' | 'warn' | 'poor' | 'na';

const GAUGE_RADIUS = 50;
const GAUGE_CIRCUMFERENCE = Number((2 * Math.PI * GAUGE_RADIUS).toFixed(2));

const TIER_META: Readonly<Record<MetricTier, { className: string; label: string; colorHex: string }>> = {
  good: { className: 'lh-status-good', label: 'Good', colorHex: '#2ECC71' },
  warn: { className: 'lh-status-warn', label: 'Needs Improvement', colorHex: '#F39C12' },
  poor: { className: 'lh-status-poor', label: 'Poor', colorHex: '#E74C3C' },
  na: { className: 'lh-status-na', label: 'N/A', colorHex: '#7F8C8D' },
};

const METRIC_LABELS: Readonly<Record<LighthouseThresholdMetric, string>> = {
  performanceScore: 'Performance Score',
  lcpMs: 'LCP',
  fcpMs: 'FCP',
  cls: 'CLS',
  tbtMs: 'TBT (Lab)',
  inpMs: 'INP',
  ttfbMs: 'TTFB',
};

function getScoreTier(score: number | null): MetricTier {
  if (score === null) return 'na';
  if (score >= 90) return 'good';
  if (score >= 50) return 'warn';
  return 'poor';
}

function getMetricTier(
  metric: 'lcpMs' | 'cls' | 'fcpMs' | 'ttfbMs' | 'INP' | 'TBT',
  value: number | null
): MetricTier {
  if (value === null) return 'na';
  switch (metric) {
    case 'lcpMs':
      return value <= 2500 ? 'good' : value <= 4000 ? 'warn' : 'poor';
    case 'cls':
      return value <= 0.1 ? 'good' : value <= 0.25 ? 'warn' : 'poor';
    case 'fcpMs':
      return value <= 1800 ? 'good' : value <= 3000 ? 'warn' : 'poor';
    case 'ttfbMs':
      return value <= 800 ? 'good' : value <= 1800 ? 'warn' : 'poor';
    case 'INP':
      return value <= 200 ? 'good' : value <= 500 ? 'warn' : 'poor';
    case 'TBT':
      return value <= 200 ? 'good' : value <= 600 ? 'warn' : 'poor';
  }
}

function formatMs(val: number | null): string {
  return val !== null ? `${val} ms` : 'N/A';
}

function formatCls(val: number | null): string {
  return val !== null ? val.toFixed(3) : 'N/A';
}

function formatThresholdValue(metric: LighthouseThresholdMetric, value: number): string {
  if (metric === 'performanceScore') return `${value}`;
  if (metric === 'cls') return value.toFixed(3);
  return `${value} ms`;
}

function renderRunStatusPill(status: LighthouseRun['status']): string {
  if (status === 'passed') {
    return `<span class="lh-status-pill lh-status-good inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-mono font-bold"><span class="w-1.5 h-1.5 rounded-full bg-emerald-400" aria-hidden="true"></span><span class="visually-hidden">Status: </span>PASSED</span>`;
  }
  return `<span class="lh-status-pill lh-status-poor inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-mono font-bold"><span class="w-1.5 h-1.5 rounded-full bg-error" aria-hidden="true"></span><span class="visually-hidden">Status: </span>FAILED</span>`;
}

function renderFormFactorBadge(formFactor: LighthouseRun['formFactor']): string {
  const safeLabel = escapeHtml(formFactor.toUpperCase());
  const icon = formFactor === 'mobile' ? 'smartphone' : formFactor === 'desktop' ? 'desktop_windows' : 'devices';
  return `<span class="lh-form-factor-badge inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono font-bold uppercase bg-surface-container text-on-surface-variant border border-outline-variant"><span class="material-symbols-outlined text-[13px]" aria-hidden="true">${icon}</span>${safeLabel}</span>`;
}

function renderCwvCard(options: {
  cardId: string;
  metricAttr: string;
  labelId?: string;
  label: string;
  subtitle: string;
  valueId: string;
  valueText: string;
  tier: MetricTier;
}): string {
  const tierMeta = TIER_META[options.tier];
  const labelIdAttr = options.labelId ? ` id="${options.labelId}"` : '';

  return `
    <div id="${options.cardId}" class="lh-cwv-card bg-surface-container-lowest border border-outline-variant rounded-xl p-gutter" data-metric="${escapeHtml(options.metricAttr)}" data-status="${options.tier}">
      <div class="flex items-center justify-between gap-2 mb-2">
        <span${labelIdAttr} class="font-label-caps text-xs uppercase tracking-wider text-on-surface-variant font-semibold">${escapeHtml(options.label)}</span>
        <span class="lh-status-pill ${tierMeta.className} inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-mono font-bold">${tierMeta.label}</span>
      </div>
      <div id="${options.valueId}" class="font-mono text-2xl font-bold text-on-surface tabular-nums">${escapeHtml(options.valueText)}</div>
      <div class="text-xs text-outline mt-1">${escapeHtml(options.subtitle)}</div>
    </div>`;
}

function renderThresholdsAndErrors(run: LighthouseRun): string {
  const parts: string[] = [];

  if (run.runtimeError) {
    parts.push(`
      <div class="lh-runtime-error bg-error/10 border border-error/30 rounded-xl p-gutter" role="alert">
        <div class="flex items-center gap-2 text-error font-label-caps text-xs uppercase font-bold mb-1">
          <span class="material-symbols-outlined text-sm" aria-hidden="true">error</span>
          <span>Lighthouse Runtime Error (${escapeHtml(run.runtimeError.code)})</span>
        </div>
        <p class="font-mono text-xs text-error/90">${escapeHtml(run.runtimeError.message)}</p>
      </div>`);
  }

  const failedItems: LighthouseThresholdResult[] = [];
  const warningItems: LighthouseThresholdResult[] = [];
  for (const item of run.thresholdResults) {
    if (!item.passed || item.severity === 'failed') {
      failedItems.push(item);
    } else if (item.severity === 'warning') {
      warningItems.push(item);
    }
  }

  if (failedItems.length > 0) {
    const itemsHtml = failedItems
      .map((item) => {
        const label = escapeHtml(METRIC_LABELS[item.metric] ?? item.metric);
        const actual = escapeHtml(formatThresholdValue(item.metric, item.actual));
        const limit = escapeHtml(formatThresholdValue(item.metric, item.limit));
        const op = item.metric === 'performanceScore' ? '&lt;' : '&gt;';
        return `<li class="text-xs font-mono text-error/90 py-0.5"><span class="font-bold">${label}</span>: observed ${actual} (breached limit ${op} ${limit})</li>`;
      })
      .join('');

    parts.push(`
      <div class="lh-threshold-failures bg-error/10 border border-error/30 rounded-xl p-gutter">
        <div class="flex items-center gap-2 text-error font-label-caps text-xs uppercase font-bold mb-2">
          <span class="material-symbols-outlined text-sm" aria-hidden="true">gpp_bad</span>
          <span>Threshold Failures (${failedItems.length})</span>
        </div>
        <ul class="list-disc list-inside space-y-1">
          ${itemsHtml}
        </ul>
      </div>`);
  }

  if (warningItems.length > 0) {
    const itemsHtml = warningItems
      .map((item) => {
        const label = escapeHtml(METRIC_LABELS[item.metric] ?? item.metric);
        const actual = escapeHtml(formatThresholdValue(item.metric, item.actual));
        const limit = escapeHtml(formatThresholdValue(item.metric, item.limit));
        return `<li class="text-xs font-mono text-amber-200/90 py-0.5"><span class="font-bold">${label}</span>: observed ${actual} (Needs Improvement; target ${limit})</li>`;
      })
      .join('');

    parts.push(`
      <div class="lh-threshold-warnings bg-amber-950/20 border border-amber-500/40 rounded-xl p-gutter">
        <div class="flex items-center gap-2 text-amber-400 font-label-caps text-xs uppercase font-bold mb-2">
          <span class="material-symbols-outlined text-sm" aria-hidden="true">warning</span>
          <span>Needs Improvement Advisories (${warningItems.length})</span>
        </div>
        <ul class="list-disc list-inside space-y-1">
          ${itemsHtml}
        </ul>
      </div>`);
  }

  if (parts.length === 0) {
    parts.push(`
      <div class="lh-thresholds-passed bg-emerald-950/20 border border-emerald-500/30 rounded-xl p-gutter">
        <div class="flex items-center gap-2 text-emerald-400 font-mono text-xs font-semibold">
          <span class="material-symbols-outlined text-sm" aria-hidden="true">verified</span>
          <span>All evaluated Lighthouse thresholds passed with no runtime errors.</span>
        </div>
      </div>`);
  }

  return `<div id="lhRunThresholds" class="lh-run-thresholds space-y-2.5">${parts.join('')}</div>`;
}

function formatCompactUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const path = parsed.pathname === '/' ? '/' : parsed.pathname;
    return `${parsed.host}${path}`;
  } catch {
    return rawUrl;
  }
}

function renderRunChips(runs: LighthouseRun[]): string {
  const passedCount = runs.filter((r) => r.status === 'passed').length;
  const failedCount = runs.length - passedCount;

  const chipsHtml = runs
    .map((run, index) => {
      const scoreTier = getScoreTier(run.performanceScore);
      const scoreMeta = TIER_META[scoreTier];
      const scoreText = run.performanceScore !== null ? String(run.performanceScore) : 'N/A';
      const selectedClass = index === 0 ? ' selected' : '';
      const compactUrl = formatCompactUrl(run.url);
      const statusFilter = run.status === 'passed' ? 'passed' : 'failed';
      const searchText = `${run.url} ${run.formFactor} ${statusFilter}`.toLowerCase();

      return `
        <button type="button" class="lh-run-row lh-run-chip${selectedClass}" data-lh-run-index="${index}" data-lh-status="${statusFilter}" data-lh-search="${escapeHtml(searchText)}" aria-pressed="${index === 0 ? 'true' : 'false'}" title="${escapeHtml(run.url)}">
          <span class="lh-status-pill ${scoreMeta.className} inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-mono font-bold tabular-nums">${escapeHtml(scoreText)}</span>
          <span class="lh-chip-ff font-mono text-[10px] uppercase tracking-wider text-on-surface-variant">${escapeHtml(run.formFactor)}</span>
          <span class="lh-chip-url font-mono text-xs text-on-surface truncate">${escapeHtml(compactUrl)}</span>
        </button>`;
    })
    .join('');

  const toolbarHtml =
    runs.length > 1
      ? `
      <div class="lh-runs-toolbar">
        <div class="lh-filter-group" role="group" aria-label="Filter runs by status">
          <button type="button" class="lh-filter-btn active" data-lh-filter="all" aria-pressed="true">All (${runs.length})</button>
          <button type="button" class="lh-filter-btn" data-lh-filter="failed" aria-pressed="false">Failed (${failedCount})</button>
          <button type="button" class="lh-filter-btn" data-lh-filter="passed" aria-pressed="false">Passed (${passedCount})</button>
        </div>
        <span id="lhVisibleCount" class="font-mono text-[11px] text-on-surface-variant whitespace-nowrap">Showing ${runs.length} of ${runs.length}</span>
      </div>`
      : '';

  return `
    <div class="lh-runs-selector-card bg-surface-container-lowest border border-outline-variant rounded-xl p-4">
      ${toolbarHtml}
      <div class="lh-run-chips-bar" role="group" aria-label="Audited Pages & Profiles">
        ${chipsHtml}
      </div>
    </div>`;
}

function renderWarningsBanner(warnings: string[]): string {
  if (warnings.length === 0) {
    return '';
  }
  const items = warnings
    .map((w) => `<li class="text-xs font-mono text-amber-200/90 py-0.5">${escapeHtml(w)}</li>`)
    .join('');

  return `
    <div class="lh-warnings-banner bg-amber-950/20 border border-amber-500/40 rounded-xl p-gutter mt-base" role="alert">
      <div class="flex items-center gap-2 text-amber-400 font-label-caps text-xs uppercase mb-2">
        <span class="material-symbols-outlined text-sm" aria-hidden="true">warning</span>
        <span>Lighthouse Ingestion Warnings (${warnings.length})</span>
      </div>
      <ul class="list-disc list-inside space-y-1">
        ${items}
      </ul>
    </div>`;
}

function renderRunsTable(runs: LighthouseRun[]): string {
  const headersHtml = `
    <tr class="bg-surface-container-low/50 border-b border-outline-variant text-xs font-label-caps uppercase text-on-surface-variant">
      <th scope="col" class="p-gutter">Audited URL</th>
      <th scope="col" class="p-gutter">Profile</th>
      <th scope="col" class="p-gutter text-right">Score</th>
      <th scope="col" class="p-gutter text-right">LCP</th>
      <th scope="col" class="p-gutter text-right">CLS</th>
      <th scope="col" class="p-gutter text-right">TBT / INP</th>
      <th scope="col" class="p-gutter text-right">Status</th>
    </tr>`;

  const rowsHtml = runs
    .map((run, index) => {
      const scoreTier = getScoreTier(run.performanceScore);
      const scoreMeta = TIER_META[scoreTier];
      const scoreText = run.performanceScore !== null ? String(run.performanceScore) : 'N/A';
      const respLabel = run.metrics.responsiveness.metric === 'INP' ? 'INP' : 'TBT';
      const respText =
        run.metrics.responsiveness.valueMs !== null
          ? `${run.metrics.responsiveness.valueMs} ms (${respLabel})`
          : 'N/A';
      const selectedClass = index === 0 ? ' selected' : '';
      const ariaCurrentAttr = index === 0 ? ' aria-current="true"' : '';

      return `
        <tr class="lh-run-row${selectedClass} border-b border-outline-variant/30 hover:bg-surface-container/30 transition-colors cursor-pointer" data-lh-run-index="${index}"${ariaCurrentAttr}>
          <td class="p-gutter font-mono text-xs text-on-surface max-w-[320px] truncate" title="${escapeHtml(run.url)}">
            <button type="button" class="lh-run-select-btn text-left w-full truncate bg-transparent border-0 p-0 font-mono text-xs text-on-surface cursor-pointer" aria-pressed="${index === 0 ? 'true' : 'false'}">${escapeHtml(run.url)}</button>
          </td>
          <td class="p-gutter">${renderFormFactorBadge(run.formFactor)}</td>
          <td class="p-gutter text-right font-mono text-xs font-bold tabular-nums">
            <span class="lh-status-pill ${scoreMeta.className} inline-flex items-center px-2 py-0.5 rounded-full">${escapeHtml(scoreText)}</span>
          </td>
          <td class="p-gutter text-right font-mono text-xs text-on-surface-variant tabular-nums">${escapeHtml(formatMs(run.metrics.lcpMs))}</td>
          <td class="p-gutter text-right font-mono text-xs text-on-surface-variant tabular-nums">${escapeHtml(formatCls(run.metrics.cls))}</td>
          <td class="p-gutter text-right font-mono text-xs text-on-surface-variant tabular-nums">${escapeHtml(respText)}</td>
          <td class="p-gutter text-right">${renderRunStatusPill(run.status)}</td>
        </tr>`;
    })
    .join('');

  return generateTableWrapper(
    'Audited Pages & Profiles',
    'Lighthouse Audited Runs',
    headersHtml,
    rowsHtml,
    'lh-runs-table'
  );
}

export function renderLighthouseSection(lh: LighthouseReport | null): string {
  if (!lh || (lh.runs.length === 0 && lh.warnings.length === 0)) {
    return `
      <div class="lh-empty-state bg-surface-container-lowest border border-outline-variant rounded-xl p-8 text-center">
        <span class="material-symbols-outlined text-3xl text-outline mb-2" aria-hidden="true">speed</span>
        <h3 class="font-display text-base font-semibold text-on-surface tracking-wide uppercase">No Lighthouse Data Available</h3>
        <p class="text-xs font-body-md text-on-surface-variant mt-1">Provide Lighthouse JSON reports via <code class="font-mono text-primary">--lighthouse</code> or place <code class="font-mono text-primary">lighthouse-results.json</code> in the input directory.</p>
      </div>`;
  }

  const warningsBanner = renderWarningsBanner(lh.warnings);

  if (lh.runs.length === 0) {
    return `
      <div class="lh-section">
        <div class="lh-empty-state bg-surface-container-lowest border border-outline-variant rounded-xl p-8 text-center">
          <span class="material-symbols-outlined text-3xl text-amber-400 mb-2" aria-hidden="true">warning</span>
          <h3 class="font-display text-base font-semibold text-on-surface tracking-wide uppercase">No Valid Lighthouse Runs Parsed</h3>
          <p class="text-xs font-body-md text-on-surface-variant mt-1">Review the ingestion warnings below for details.</p>
        </div>
        ${warningsBanner}
      </div>`;
  }

  const { summary } = lh;
  const avgScoreText = summary.avgPerformanceScore !== null ? String(summary.avgPerformanceScore) : 'N/A';
  const worstScoreText = summary.worstPerformanceScore !== null ? String(summary.worstPerformanceScore) : 'N/A';

  const selectedRun = lh.runs[0];
  const scoreTier = getScoreTier(selectedRun.performanceScore);
  const scoreMeta = TIER_META[scoreTier];
  const scoreValueText = selectedRun.performanceScore !== null ? String(selectedRun.performanceScore) : 'N/A';
  const scoreDataAttr = selectedRun.performanceScore !== null ? String(selectedRun.performanceScore) : '';
  const clampedScore =
    selectedRun.performanceScore !== null
      ? Math.max(0, Math.min(100, selectedRun.performanceScore))
      : 0;
  const dashOffset =
    selectedRun.performanceScore !== null
      ? Number((GAUGE_CIRCUMFERENCE * (1 - clampedScore / 100)).toFixed(2))
      : GAUGE_CIRCUMFERENCE;

  const respMetric = selectedRun.metrics.responsiveness.metric;
  const respLabel = respMetric === 'INP' ? 'INP' : 'TBT (Lab)';
  const respSubtitle =
    respMetric === 'INP' ? 'Interaction to Next Paint (Field)' : 'Total Blocking Time (Synthetic Lab)';

  const cwvCardsHtml = [
    renderCwvCard({
      cardId: 'lhCardLcp',
      metricAttr: 'lcpMs',
      label: 'LCP',
      subtitle: 'Largest Contentful Paint',
      valueId: 'lhValLcp',
      valueText: formatMs(selectedRun.metrics.lcpMs),
      tier: getMetricTier('lcpMs', selectedRun.metrics.lcpMs),
    }),
    renderCwvCard({
      cardId: 'lhCardCls',
      metricAttr: 'cls',
      label: 'CLS',
      subtitle: 'Cumulative Layout Shift',
      valueId: 'lhValCls',
      valueText: formatCls(selectedRun.metrics.cls),
      tier: getMetricTier('cls', selectedRun.metrics.cls),
    }),
    renderCwvCard({
      cardId: 'lhCardResp',
      metricAttr: 'responsiveness',
      labelId: 'lhLabelResp',
      label: respLabel,
      subtitle: respSubtitle,
      valueId: 'lhValResp',
      valueText: formatMs(selectedRun.metrics.responsiveness.valueMs),
      tier: getMetricTier(respMetric, selectedRun.metrics.responsiveness.valueMs),
    }),
    renderCwvCard({
      cardId: 'lhCardFcp',
      metricAttr: 'fcpMs',
      label: 'FCP',
      subtitle: 'First Contentful Paint',
      valueId: 'lhValFcp',
      valueText: formatMs(selectedRun.metrics.fcpMs),
      tier: getMetricTier('fcpMs', selectedRun.metrics.fcpMs),
    }),
    renderCwvCard({
      cardId: 'lhCardTtfb',
      metricAttr: 'ttfbMs',
      label: 'TTFB',
      subtitle: 'Time to First Byte',
      valueId: 'lhValTtfb',
      valueText: formatMs(selectedRun.metrics.ttfbMs),
      tier: getMetricTier('ttfbMs', selectedRun.metrics.ttfbMs),
    }),
  ].join('');

  return `
    <div class="lh-section">
      <div class="lh-summary-header bg-surface-container-lowest border border-outline-variant rounded-xl px-4 py-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 class="font-display text-base font-semibold text-on-surface tracking-wide uppercase">Frontend Performance Overview</h3>
          <p class="text-xs font-mono text-on-surface-variant mt-0.5">${summary.totalRuns} ${summary.totalRuns === 1 ? 'audited run' : 'audited runs'} consolidated from Lighthouse</p>
        </div>
        <div class="flex flex-wrap items-center gap-3">
          <span class="lh-status-pill lh-status-good inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-mono font-bold">
            <span class="w-1.5 h-1.5 rounded-full bg-emerald-400" aria-hidden="true"></span>${summary.passedRuns} PASSED
          </span>
          <span class="lh-status-pill ${summary.failedRuns > 0 ? 'lh-status-poor' : 'lh-status-na'} inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-mono font-bold">
            <span class="w-1.5 h-1.5 rounded-full ${summary.failedRuns > 0 ? 'bg-error' : 'bg-outline'}" aria-hidden="true"></span>${summary.failedRuns} FAILED
          </span>
          <div class="px-3 py-1 rounded-lg bg-surface-container border border-outline-variant text-xs font-mono tabular-nums">
            <span class="text-on-surface-variant">Avg:</span> <span class="text-on-surface font-bold">${escapeHtml(avgScoreText)}</span>
            <span class="text-outline mx-1.5">|</span>
            <span class="text-on-surface-variant">Worst:</span> <span class="text-primary font-bold">${escapeHtml(worstScoreText)}</span>
          </div>
        </div>
      </div>

      ${renderRunChips(lh.runs)}

      <div class="lh-selected-run bg-surface-container-lowest border border-outline-variant rounded-xl p-4">
        <div class="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
          <div class="lg:col-span-5 flex flex-col sm:flex-row items-center gap-5 min-w-0">
            <div class="lh-gauge-wrapper relative flex items-center justify-center shrink-0">
              <svg class="lh-gauge-svg" viewBox="0 0 120 120" width="120" height="120" role="img" aria-label="Lighthouse Performance Score">
                <circle class="lh-gauge-track" cx="60" cy="60" r="${GAUGE_RADIUS}" fill="none" stroke="#1F2833" stroke-width="8" />
                <circle id="lhScoreGauge" class="lh-gauge-ring ${scoreMeta.className}" data-score="${escapeHtml(scoreDataAttr)}" cx="60" cy="60" r="${GAUGE_RADIUS}" fill="none" stroke="${scoreMeta.colorHex}" stroke-width="8" stroke-linecap="round" stroke-dasharray="${GAUGE_CIRCUMFERENCE}" stroke-dashoffset="${dashOffset}" transform="rotate(-90 60 60)" />
              </svg>
              <div class="absolute inset-0 flex flex-col items-center justify-center">
                <span id="lhScoreValue" class="font-mono text-3xl font-bold text-on-surface tabular-nums">${escapeHtml(scoreValueText)}</span>
                <span class="font-label-caps text-[10px] uppercase tracking-widest text-on-surface-variant">Score</span>
              </div>
            </div>

            <div class="flex-1 min-w-0 w-full">
              <div class="flex flex-wrap items-center gap-2 mb-2">
                <span id="lhSelectedFormFactor" class="lh-form-factor-badge inline-flex items-center gap-1 px-2 py-0.5 rounded text-[11px] font-mono font-bold uppercase bg-surface-container text-on-surface-variant border border-outline-variant">${escapeHtml(selectedRun.formFactor.toUpperCase())}</span>
                <span id="lhSelectedStatus" class="lh-status-pill ${selectedRun.status === 'passed' ? 'lh-status-good' : 'lh-status-poor'} inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-mono font-bold">${selectedRun.status === 'passed' ? 'PASSED' : 'FAILED'}</span>
              </div>
              <div id="lhSelectedUrl" class="font-mono text-sm text-on-surface font-semibold break-all" title="${escapeHtml(selectedRun.url)}">${escapeHtml(selectedRun.url)}</div>
            </div>
          </div>

          <div class="lg:col-span-7 lh-thresholds-pane">
            ${renderThresholdsAndErrors(selectedRun)}
          </div>
        </div>
      </div>

      <div class="lh-cwv-grid grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        ${cwvCardsHtml}
      </div>

      <details class="lh-runs-details">
        <summary class="lh-runs-summary font-label-caps text-xs uppercase tracking-widest text-on-surface-variant cursor-pointer select-none">
          All Audited Runs Matrix (${lh.runs.length})
        </summary>
        <div class="mt-3">
          ${renderRunsTable(lh.runs)}
        </div>
      </details>
      ${warningsBanner}
    </div>`;
}
