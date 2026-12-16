export type DataTableSortDirection = 'ascending' | 'descending';

export interface DataTableSort {
  column: string;
  direction: DataTableSortDirection;
}

export interface SavedTableView {
  id: string;
  name: string;
  columns: string[];
  sort?: DataTableSort;
  filters: Record<string, string>;
  createdAt: string;
  updatedAt: string;
}

export interface TableStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

const STORAGE_PREFIX = 'openmole.tableView';
const MAX_SAVED_VIEWS = 20;
const MAX_COLUMNS = 50;
const MAX_FILTER_ENTRIES = 30;
const MAX_FILTER_VALUE_LENGTH = 500;

function columnsStorageKey(tableId: string) {
  return `${STORAGE_PREFIX}.${encodeURIComponent(tableId)}.columns.v1`;
}

function viewsStorageKey(tableId: string) {
  return `${STORAGE_PREFIX}.${encodeURIComponent(tableId)}.views.v1`;
}

function resolveStorage(storage?: TableStorage): TableStorage | undefined {
  if (storage) return storage;
  try {
    return typeof window === 'undefined' ? undefined : window.localStorage;
  } catch {
    return undefined;
  }
}

function readJson(storage: TableStorage | undefined, key: string): unknown {
  if (!storage) return undefined;
  try {
    const raw = storage.getItem(key);
    return raw ? JSON.parse(raw) : undefined;
  } catch {
    return undefined;
  }
}

function writeJson(
  storage: TableStorage | undefined,
  key: string,
  value: unknown,
) {
  if (!storage) return;
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch {
    // Preferences remain usable for the current session when storage is unavailable.
  }
}

function sanitizeColumns(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const columns: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const column = item.trim();
    if (!column || column.length > 100 || columns.includes(column)) continue;
    columns.push(column);
    if (columns.length >= MAX_COLUMNS) break;
  }
  return columns;
}

function sanitizeFilters(value: unknown): Record<string, string> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const filters: Record<string, string> = {};
  for (const [key, rawValue] of Object.entries(value)) {
    if (Object.keys(filters).length >= MAX_FILTER_ENTRIES) break;
    if (!key.trim() || key.length > 64) continue;
    if (
      typeof rawValue !== 'string' &&
      typeof rawValue !== 'number' &&
      typeof rawValue !== 'boolean'
    ) {
      continue;
    }
    const normalized = String(rawValue).slice(0, MAX_FILTER_VALUE_LENGTH);
    if (!normalized) continue;
    filters[key] = normalized;
  }
  return filters;
}

function sanitizeSort(value: unknown): DataTableSort | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const sort = value as Record<string, unknown>;
  if (typeof sort.column !== 'string' || !sort.column.trim()) return undefined;
  if (sort.direction !== 'ascending' && sort.direction !== 'descending') {
    return undefined;
  }
  return {
    column: sort.column.trim().slice(0, 100),
    direction: sort.direction,
  };
}

function normalizeSavedView(value: unknown): SavedTableView | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const view = value as Record<string, unknown>;
  if (typeof view.id !== 'string' || !view.id.trim()) return undefined;
  if (typeof view.name !== 'string' || !view.name.trim()) return undefined;
  return {
    id: view.id.trim().slice(0, 120),
    name: view.name.trim().slice(0, 60),
    columns: sanitizeColumns(view.columns),
    ...(sanitizeSort(view.sort) ? { sort: sanitizeSort(view.sort) } : {}),
    filters: sanitizeFilters(view.filters),
    createdAt: typeof view.createdAt === 'string' ? view.createdAt : '',
    updatedAt: typeof view.updatedAt === 'string' ? view.updatedAt : '',
  };
}

export function readColumnPreferences(
  tableId: string,
  availableColumns: string[],
  storage?: TableStorage,
): string[] {
  const stored = sanitizeColumns(
    readJson(resolveStorage(storage), columnsStorageKey(tableId)),
  );
  if (!stored.length) return [];
  const selected = new Set(stored);
  return availableColumns.filter((column) => selected.has(column));
}

export function writeColumnPreferences(
  tableId: string,
  columns: string[],
  storage?: TableStorage,
) {
  writeJson(
    resolveStorage(storage),
    columnsStorageKey(tableId),
    sanitizeColumns(columns),
  );
}

export function resetColumnPreferences(
  tableId: string,
  storage?: TableStorage,
) {
  const resolved = resolveStorage(storage);
  if (!resolved) return;
  try {
    resolved.removeItem?.(columnsStorageKey(tableId));
  } catch {
    // Ignore unavailable storage.
  }
}

export function readSavedViews(
  tableId: string,
  storage?: TableStorage,
): SavedTableView[] {
  const raw = readJson(resolveStorage(storage), viewsStorageKey(tableId));
  if (!Array.isArray(raw)) return [];
  const views: SavedTableView[] = [];
  const seenIds = new Set<string>();
  for (const item of raw) {
    const view = normalizeSavedView(item);
    if (!view || seenIds.has(view.id)) continue;
    seenIds.add(view.id);
    views.push(view);
    if (views.length >= MAX_SAVED_VIEWS) break;
  }
  return views;
}

export function upsertSavedView(
  tableId: string,
  input: {
    name: string;
    columns: string[];
    sort?: DataTableSort;
    filters?: Record<string, string>;
  },
  storage?: TableStorage,
  now = new Date(),
): SavedTableView[] {
  const name = input.name.trim().slice(0, 60);
  if (!name) return readSavedViews(tableId, storage);

  const existing = readSavedViews(tableId, storage);
  const existingIndex = existing.findIndex(
    (view) => view.name.toLocaleLowerCase() === name.toLocaleLowerCase(),
  );
  const timestamp = now.toISOString();
  const normalizedSort = sanitizeSort(input.sort);
  const saved: SavedTableView =
    existingIndex >= 0
      ? {
          ...existing[existingIndex],
          name,
          columns: sanitizeColumns(input.columns),
          ...(normalizedSort ? { sort: normalizedSort } : {}),
          filters: sanitizeFilters(input.filters),
          updatedAt: timestamp,
        }
      : {
          id: `view-${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          name,
          columns: sanitizeColumns(input.columns),
          ...(normalizedSort ? { sort: normalizedSort } : {}),
          filters: sanitizeFilters(input.filters),
          createdAt: timestamp,
          updatedAt: timestamp,
        };
  if (existingIndex >= 0 && !normalizedSort) {
    delete saved.sort;
  }

  const next =
    existingIndex >= 0
      ? existing.map((view, index) => (index === existingIndex ? saved : view))
      : [saved, ...existing].slice(0, MAX_SAVED_VIEWS);
  writeJson(resolveStorage(storage), viewsStorageKey(tableId), next);
  return next;
}

export function removeSavedView(
  tableId: string,
  viewId: string,
  storage?: TableStorage,
): SavedTableView[] {
  const next = readSavedViews(tableId, storage).filter(
    (view) => view.id !== viewId,
  );
  writeJson(resolveStorage(storage), viewsStorageKey(tableId), next);
  return next;
}

export function tableSortToQuery(sort?: DataTableSort): {
  sortBy?: string;
  sortOrder?: 'asc' | 'desc';
} {
  if (!sort) return {};
  return {
    sortBy: sort.column,
    sortOrder: sort.direction === 'ascending' ? 'asc' : 'desc',
  };
}
