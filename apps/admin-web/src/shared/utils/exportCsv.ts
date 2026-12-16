export interface CsvColumn {
  key: string;
  label: string;
  value?(row: Record<string, unknown>): unknown;
}

function normalizeCsvValue(value: unknown): { text: string; protect: boolean } {
  if (value === null || value === undefined) return { text: '', protect: false };
  if (typeof value === 'number' || typeof value === 'boolean') {
    return { text: String(value), protect: false };
  }
  if (value instanceof Date) {
    return { text: value.toISOString(), protect: false };
  }
  if (typeof value === 'string') {
    return { text: value, protect: true };
  }
  try {
    return { text: JSON.stringify(value), protect: true };
  } catch {
    return { text: String(value), protect: true };
  }
}

export function protectCsvFormula(text: string): string {
  if (/^\s*[=+\-@]/.test(text) || /^[\t\r]/.test(text)) {
    return `'${text}`;
  }
  return text;
}

export function csvCell(value: unknown): string {
  const normalized = normalizeCsvValue(value);
  const text = normalized.protect
    ? protectCsvFormula(normalized.text)
    : normalized.text;
  return `"${text.replace(/"/g, '""')}"`;
}

export function serializeCsv(
  rows: Record<string, unknown>[],
  columns: CsvColumn[],
): string {
  const header = columns.map((column) => csvCell(column.label)).join(',');
  const lines = rows.map((row) =>
    columns
      .map((column) =>
        csvCell(
          column.value
            ? column.value(row)
            : row[column.key],
        ),
      )
      .join(','),
  );
  return [header, ...lines].join('\r\n');
}

export function csvFilename(
  baseName: string,
  selection: 'page' | 'selected',
  date = new Date(),
) {
  const safeBase =
    baseName
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'export';
  const suffix = selection === 'selected' ? '-selected' : '';
  return `${safeBase}${suffix}-${date.toISOString().slice(0, 10)}.csv`;
}

export function downloadCsv(filename: string, csv: string) {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blob = new Blob([`\uFEFF${csv}`], {
    type: 'text/csv;charset=utf-8;',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}
