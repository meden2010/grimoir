export class SafeString {
  constructor(public value: string) {}
  toString() {
    return this.value;
  }
}

export const safe = (val: string) => new SafeString(val);

// ⚡ Bolt Optimization: Replaced sequential replace calls with a single regex and a map.
// Expected savings: Reduces O(5N) string allocations to O(N), saving memory and CPU on large reports.
const ESCAPE_MAP: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#039;',
};

export const escapeHtml = (unsafe: string): string => {
  if (!unsafe) return '';
  return String(unsafe).replace(/[&<>"']/g, (m) => ESCAPE_MAP[m]);
};

export const generateTableWrapper = (
  title: string,
  ariaLabel: string,
  headersHtml: string,
  rowsHtml: string,
  tableClassName?: string
): string => {
  const tableClass = tableClassName
    ? `w-full text-left grimoir-data-table ${tableClassName}`
    : 'w-full text-left grimoir-data-table';

  return `
      <div class="bg-surface-container-lowest border border-outline-variant rounded-xl p-gutter mt-base">
        <h3 class="font-display text-base font-semibold text-on-surface tracking-wide uppercase mb-base">${title}</h3>
        <div class="overflow-x-auto grimoir-table-wrapper" tabindex="0" role="region" aria-label="${ariaLabel}">
          <table class="${tableClass}">
            <thead>
              ${headersHtml}
            </thead>
            <tbody>
              ${rowsHtml}
            </tbody>
          </table>
        </div>
      </div>`;
};
