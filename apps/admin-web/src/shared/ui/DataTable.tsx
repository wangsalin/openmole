import { BookmarkPlus, Columns3, Download, Trash2 } from 'lucide-react';
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { columnLabels } from '../config/labels';
import {
  csvFilename,
  downloadCsv,
  serializeCsv,
  type CsvColumn,
} from '../utils/exportCsv';
import { compareTableValues, formatRecordValue } from '../utils/format';
import {
  readColumnPreferences,
  readSavedViews,
  removeSavedView,
  resetColumnPreferences,
  upsertSavedView,
  writeColumnPreferences,
  type DataTableSort,
  type SavedTableView,
} from './tableViewPreferences';

export type {
  DataTableSort,
  DataTableSortDirection,
  SavedTableView,
} from './tableViewPreferences';

export interface DataTableAction {
  label: string;
  tone?: 'danger' | 'primary';
  onClick(row: Record<string, unknown>): void;
}

export interface DataTableExtraAction {
  label: string;
  onClick(row: Record<string, unknown>): void;
}

export interface DataTableProps {
  rows: Record<string, unknown>[];
  loading: boolean;
  preferredColumns?: string[];
  allColumns?: string[];
  sortable?: boolean;
  sortableColumns?: string[];
  serverSort?: DataTableSort;
  onServerSortChange?: (sort: DataTableSort | undefined) => void;
  statusLabels?: Record<string, string>;
  onView?: (row: Record<string, unknown>) => void;
  onEdit?: (row: Record<string, unknown>) => void;
  actions?: DataTableAction[];
  extraActions?: DataTableExtraAction[];
  tableId?: string;
  selectable?: boolean;
  selectedRowIds?: string[];
  onSelectionChange?: (ids: string[]) => void;
  getRowId?: (row: Record<string, unknown>, index: number) => string;
  filterSnapshot?: Record<string, string>;
  onApplySavedView?: (view: SavedTableView) => void;
  renderCell?: (
    column: string,
    row: Record<string, unknown>,
  ) => ReactNode | undefined;
  columnLabelsOverride?: Record<string, string>;
  exportFilename?: string;
  tableClassName?: string;
  tableWrapperClassName?: string;
  emptyTitle?: string;
  emptyDescription?: string;
  viewLabel?: string;
  editLabel?: string;
}

function filterSnapshotKey(filters?: Record<string, string>) {
  if (!filters) return '';
  return Object.entries(filters)
    .filter(([, value]) => value !== '')
    .sort(([left], [right]) => left.localeCompare(right))
    .map(
      ([key, value]) =>
        `${encodeURIComponent(key)}=${encodeURIComponent(value)}`,
    )
    .join('&');
}

export function DataTable({
  rows,
  loading,
  preferredColumns,
  allColumns,
  onView,
  onEdit,
  actions,
  extraActions,
  sortable = true,
  sortableColumns,
  serverSort,
  onServerSortChange,
  statusLabels,
  tableId,
  selectable = false,
  selectedRowIds,
  onSelectionChange,
  getRowId,
  filterSnapshot,
  onApplySavedView,
  renderCell,
  columnLabelsOverride,
  exportFilename,
  tableClassName,
  tableWrapperClassName,
  emptyTitle,
  emptyDescription,
  viewLabel = '详情',
  editLabel = '编辑',
}: DataTableProps) {
  const availableColumns = useMemo(() => {
    if (allColumns?.length) return allColumns;
    if (preferredColumns?.length) return preferredColumns;
    const keys = new Set<string>();
    rows
      .slice(0, 5)
      .forEach((row) =>
        Object.keys(row)
          .slice(0, 6)
          .forEach((key) => keys.add(key)),
      );
    return [...keys];
  }, [allColumns, preferredColumns, rows]);

  const defaultColumns = useMemo(() => {
    if (!preferredColumns?.length) return availableColumns;
    const available = new Set(availableColumns);
    const preferred = preferredColumns.filter((column) => available.has(column));
    return preferred.length ? preferred : availableColumns;
  }, [availableColumns, preferredColumns]);

  const availableKey = availableColumns.join('\u0000');
  const defaultKey = defaultColumns.join('\u0000');

  const [visibleColumns, setVisibleColumns] = useState<string[]>(() => {
    if (tableId) {
      const stored = readColumnPreferences(tableId, availableColumns);
      if (stored.length) return stored;
    }
    return defaultColumns;
  });
  const [localSort, setLocalSort] = useState<DataTableSort>();
  const [savedViews, setSavedViews] = useState<SavedTableView[]>(() =>
    tableId ? readSavedViews(tableId) : [],
  );
  const [activeViewId, setActiveViewId] = useState('');
  const [columnPanelOpen, setColumnPanelOpen] = useState(false);
  const [viewPanelOpen, setViewPanelOpen] = useState(false);
  const [viewName, setViewName] = useState('');
  const [internalSelection, setInternalSelection] = useState<string[]>([]);
  const selectAllRef = useRef<HTMLInputElement>(null);
  const currentFilterKey = filterSnapshotKey(filterSnapshot);
  const lastFilterKeyRef = useRef(currentFilterKey);
  const appliedFilterKeyRef = useRef<string | undefined>(undefined);

  useEffect(() => {
    const allowed = new Set(availableColumns);
    if (tableId) {
      const stored = readColumnPreferences(tableId, availableColumns);
      setVisibleColumns(
        stored.length
          ? stored
          : defaultColumns.filter((column) => allowed.has(column)),
      );
      setSavedViews(readSavedViews(tableId));
    } else {
      setVisibleColumns(
        defaultColumns.filter((column) => allowed.has(column)),
      );
      setSavedViews([]);
    }
    setActiveViewId('');
    setColumnPanelOpen(false);
    setViewPanelOpen(false);
  }, [tableId, availableKey, defaultKey]);

  const columns = useMemo(() => {
    const allowed = new Set(availableColumns);
    const selected = visibleColumns.filter((column) => allowed.has(column));
    if (selected.length) return selected;
    return defaultColumns.length ? defaultColumns : availableColumns;
  }, [availableColumns, defaultColumns, visibleColumns]);

  const canSortColumn = (column: string) =>
    sortable && (!sortableColumns || sortableColumns.includes(column));
  const activeSort = onServerSortChange ? serverSort : localSort;

  const sortedRows = useMemo(() => {
    if (
      onServerSortChange ||
      !activeSort ||
      !columns.includes(activeSort.column)
    ) {
      return rows;
    }
    const multiplier = activeSort.direction === 'ascending' ? 1 : -1;
    return [...rows].sort(
      (left, right) =>
        compareTableValues(left[activeSort.column], right[activeSort.column]) *
        multiplier,
    );
  }, [activeSort, columns, onServerSortChange, rows]);

  const rowId = (row: Record<string, unknown>, index: number) =>
    getRowId ? getRowId(row, index) : String(row.id ?? index);
  const rowIds = useMemo(
    () => sortedRows.map((row, index) => rowId(row, index)),
    [getRowId, sortedRows],
  );
  const selectedIds = selectedRowIds ?? internalSelection;
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);
  const pageSelectedCount = rowIds.filter((id) => selectedSet.has(id)).length;
  const allPageSelected =
    rowIds.length > 0 && pageSelectedCount === rowIds.length;
  const somePageSelected = pageSelectedCount > 0 && !allPageSelected;
  const selectedRows = sortedRows.filter((row, index) =>
    selectedSet.has(rowId(row, index)),
  );

  useEffect(() => {
    if (selectAllRef.current) {
      selectAllRef.current.indeterminate = somePageSelected;
    }
  }, [rows, somePageSelected]);

  useEffect(() => {
    if (appliedFilterKeyRef.current === currentFilterKey) {
      appliedFilterKeyRef.current = undefined;
      lastFilterKeyRef.current = currentFilterKey;
      return;
    }
    appliedFilterKeyRef.current = undefined;
    if (lastFilterKeyRef.current !== currentFilterKey) {
      lastFilterKeyRef.current = currentFilterKey;
      setActiveViewId('');
    }
  }, [currentFilterKey]);

  function updateSelection(nextIds: string[]) {
    if (selectedRowIds === undefined) setInternalSelection(nextIds);
    onSelectionChange?.(nextIds);
  }

  function toggleRow(id: string, checked: boolean) {
    updateSelection(
      checked
        ? [...selectedIds.filter((selectedId) => selectedId !== id), id]
        : selectedIds.filter((selectedId) => selectedId !== id),
    );
  }

  function togglePage(checked: boolean) {
    const pageIds = new Set(rowIds);
    if (checked) {
      updateSelection([
        ...selectedIds.filter((selectedId) => !pageIds.has(selectedId)),
        ...rowIds,
      ]);
      return;
    }
    updateSelection(selectedIds.filter((selectedId) => !pageIds.has(selectedId)));
  }

  function getColumnLabel(column: string) {
    return columnLabelsOverride?.[column] ?? columnLabels[column] ?? column;
  }

  function handleSort(column: string) {
    if (!canSortColumn(column)) return;
    const next: DataTableSort = {
      column,
      direction:
        activeSort?.column === column && activeSort.direction === 'ascending'
          ? 'descending'
          : 'ascending',
    };
    setActiveViewId('');
    if (onServerSortChange) onServerSortChange(next);
    else setLocalSort(next);
  }

  function toggleColumn(column: string, checked: boolean) {
    const selected = new Set(columns);
    if (checked) selected.add(column);
    else selected.delete(column);
    const next = availableColumns.filter((item) => selected.has(item));
    if (!next.length) return;
    setVisibleColumns(next);
    setActiveViewId('');
    if (tableId) writeColumnPreferences(tableId, next);
  }

  function restoreDefaultColumns() {
    setVisibleColumns(defaultColumns);
    setActiveViewId('');
    if (tableId) resetColumnPreferences(tableId);
  }

  function saveCurrentView() {
    if (!tableId || !viewName.trim()) return;
    const next = upsertSavedView(tableId, {
      name: viewName,
      columns,
      sort: activeSort,
      filters: filterSnapshot,
    });
    setSavedViews(next);
    const saved = next.find(
      (view) =>
        view.name.toLocaleLowerCase() === viewName.trim().toLocaleLowerCase(),
    );
    setActiveViewId(saved?.id ?? '');
    setViewName('');
    setViewPanelOpen(false);
  }

  function applySavedView(viewId: string) {
    setActiveViewId(viewId);
    const view = savedViews.find((item) => item.id === viewId);
    if (!view) return;
    appliedFilterKeyRef.current = filterSnapshotKey(view.filters);

    const allowed = new Set(availableColumns);
    const nextColumns = view.columns.filter((column) => allowed.has(column));
    const resolvedColumns = nextColumns.length ? nextColumns : defaultColumns;
    setVisibleColumns(resolvedColumns);
    if (tableId) writeColumnPreferences(tableId, resolvedColumns);

    const nextSort =
      view.sort && canSortColumn(view.sort.column) ? view.sort : undefined;
    setLocalSort(nextSort);
    onServerSortChange?.(nextSort);
    onApplySavedView?.(view);
    setColumnPanelOpen(false);
    setViewPanelOpen(false);
  }

  function deleteActiveView() {
    if (!tableId || !activeViewId) return;
    setSavedViews(removeSavedView(tableId, activeViewId));
    setActiveViewId('');
  }

  function exportRows(
    targetRows: Record<string, unknown>[],
    selection: 'page' | 'selected',
  ) {
    if (!targetRows.length || !columns.length) return;
    const csvColumns: CsvColumn[] = columns.map((column) => ({
      key: column,
      label: getColumnLabel(column),
      value: (row) => {
        const value = row[column];
        if (
          column === 'status' &&
          typeof value === 'string' &&
          statusLabels?.[value]
        ) {
          return statusLabels[value];
        }
        return value;
      },
    }));
    downloadCsv(
      csvFilename(exportFilename ?? tableId ?? 'export', selection),
      serializeCsv(targetRows, csvColumns),
    );
  }

  const hasActions = Boolean(
    onView || onEdit || actions?.length || extraActions?.length,
  );
  const hasToolbar = Boolean(tableId);

  return (
    <div className="data-table-shell">
      {hasToolbar ? (
        <>
          <div className="data-table-toolbar" aria-label="表格工具栏">
            <div className="data-table-toolbar-main">
              {selectable ? (
                <span className="data-table-selection-count" role="status">
                  已选 {selectedIds.length} 项
                </span>
              ) : (
                <span className="data-table-column-count">
                  显示 {columns.length} / {availableColumns.length} 列
                </span>
              )}
              {selectable && selectedIds.length > 0 ? (
                <button
                  type="button"
                  className="ghost-button data-table-compact-button"
                  onClick={() => updateSelection([])}
                >
                  清除选择
                </button>
              ) : null}
            </div>
            <div className="data-table-toolbar-actions">
              <select
                aria-label="保存的视图"
                className="data-table-view-select"
                value={activeViewId}
                onChange={(event) => applySavedView(event.target.value)}
              >
                <option value="">保存的视图</option>
                {savedViews.map((view) => (
                  <option key={view.id} value={view.id}>
                    {view.name}
                  </option>
                ))}
              </select>
              {activeViewId ? (
                <button
                  type="button"
                  className="ghost-button data-table-icon-button"
                  aria-label="删除保存的视图"
                  title="删除保存的视图"
                  onClick={deleteActiveView}
                >
                  <Trash2 size={15} aria-hidden="true" />
                </button>
              ) : null}
              <button
                type="button"
                className="ghost-button data-table-compact-button"
                aria-expanded={viewPanelOpen}
                onClick={() => {
                  setViewPanelOpen((open) => !open);
                  setColumnPanelOpen(false);
                }}
              >
                <BookmarkPlus size={15} aria-hidden="true" />
                保存视图
              </button>
              <button
                type="button"
                className="ghost-button data-table-compact-button"
                aria-expanded={columnPanelOpen}
                onClick={() => {
                  setColumnPanelOpen((open) => !open);
                  setViewPanelOpen(false);
                }}
              >
                <Columns3 size={15} aria-hidden="true" />
                列设置
              </button>
              <button
                type="button"
                className="ghost-button data-table-compact-button"
                disabled={!sortedRows.length}
                onClick={() => exportRows(sortedRows, 'page')}
              >
                <Download size={15} aria-hidden="true" />
                导出当前页
              </button>
              {selectable ? (
                <button
                  type="button"
                  className="ghost-button data-table-compact-button"
                  disabled={!selectedRows.length}
                  onClick={() => exportRows(selectedRows, 'selected')}
                >
                  <Download size={15} aria-hidden="true" />
                  导出选中
                </button>
              ) : null}
            </div>
          </div>

          {columnPanelOpen ? (
            <section className="data-table-popover" aria-label="列设置">
              <div className="data-table-popover-heading">
                <strong>显示列</strong>
                <button
                  type="button"
                  className="ghost-button data-table-compact-button"
                  onClick={restoreDefaultColumns}
                >
                  恢复默认
                </button>
              </div>
              <div className="data-table-column-grid">
                {availableColumns.map((column) => {
                  const checked = columns.includes(column);
                  return (
                    <label key={column}>
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={checked && columns.length === 1}
                        onChange={(event) =>
                          toggleColumn(column, event.target.checked)
                        }
                      />
                      <span>{getColumnLabel(column)}</span>
                    </label>
                  );
                })}
              </div>
            </section>
          ) : null}

          {viewPanelOpen ? (
            <section className="data-table-popover" aria-label="保存当前视图">
              <form
                className="data-table-view-form"
                onSubmit={(event) => {
                  event.preventDefault();
                  saveCurrentView();
                }}
              >
                <label>
                  <span>视图名称</span>
                  <input
                    type="text"
                    value={viewName}
                    maxLength={60}
                    placeholder="例如：高价值活跃租户"
                    onChange={(event) => setViewName(event.target.value)}
                  />
                </label>
                <button
                  type="submit"
                  className="primary-button"
                  disabled={!viewName.trim()}
                >
                  保存当前视图
                </button>
              </form>
              <p className="data-table-popover-hint">
                保存当前可见列、排序方式与已应用的筛选条件；再次使用同名视图会覆盖原视图。
              </p>
            </section>
          ) : null}
        </>
      ) : null}

      {loading ? (
        <div className="empty-state">加载中</div>
      ) : !rows.length ? (
        emptyTitle || emptyDescription ? (
          <div className="empty-state data-table-empty">
            {emptyTitle ? <strong>{emptyTitle}</strong> : null}
            {emptyDescription ? <span>{emptyDescription}</span> : null}
          </div>
        ) : (
          <div className="empty-state">暂无数据</div>
        )
      ) : (
        <div
          className={`table-wrap${tableWrapperClassName ? ` ${tableWrapperClassName}` : ''}`}
        >
          <table className={tableClassName}>
            <thead>
              <tr>
                {selectable ? (
                  <th className="data-table-select-cell">
                    <input
                      ref={selectAllRef}
                      type="checkbox"
                      aria-label="选择当前页全部行"
                      checked={allPageSelected}
                      disabled={!rowIds.length}
                      onChange={(event) => togglePage(event.target.checked)}
                    />
                  </th>
                ) : null}
                {columns.map((column) => {
                  const sortableColumn = canSortColumn(column);
                  const label = getColumnLabel(column);
                  return (
                    <th
                      key={column}
                      aria-sort={
                        sortableColumn
                          ? activeSort?.column === column
                            ? activeSort.direction
                            : 'none'
                          : undefined
                      }
                    >
                      {sortableColumn ? (
                        <button
                          type="button"
                          className="sort-button"
                          aria-label={`按${label}${
                            activeSort?.column === column &&
                            activeSort.direction === 'ascending'
                              ? '降序'
                              : '升序'
                          }排序`}
                          onClick={() => handleSort(column)}
                        >
                          <span>{label}</span>
                          <span className="sort-indicator" aria-hidden="true">
                            {activeSort?.column === column
                              ? activeSort.direction === 'ascending'
                                ? '↑'
                                : '↓'
                              : '↕'}
                          </span>
                        </button>
                      ) : (
                        label
                      )}
                    </th>
                  );
                })}
                {hasActions ? <th>操作</th> : null}
              </tr>
            </thead>
            <tbody>
              {sortedRows.map((row, index) => {
                const id = rowId(row, index);
                return (
                  <tr
                    key={id}
                    className={selectedSet.has(id) ? 'is-selected' : undefined}
                  >
                    {selectable ? (
                      <td
                        className="data-table-select-cell"
                        data-label="选择"
                      >
                        <input
                          type="checkbox"
                          aria-label={`选择第 ${index + 1} 行`}
                          checked={selectedSet.has(id)}
                          onChange={(event) =>
                            toggleRow(id, event.target.checked)
                          }
                        />
                      </td>
                    ) : null}
                    {columns.map((column) => {
                      const rendered = renderCell?.(column, row);
                      return (
                        <td
                          key={column}
                          data-column={column}
                          data-label={getColumnLabel(column)}
                        >
                          {rendered === undefined
                            ? formatRecordValue(
                                column,
                                row[column],
                                statusLabels,
                              )
                            : rendered}
                        </td>
                      );
                    })}
                    {hasActions ? (
                      <td data-label="操作">
                        <div className="table-actions">
                          {extraActions?.map((action) => (
                            <button
                              type="button"
                              key={action.label}
                              onClick={() => action.onClick(row)}
                            >
                              {action.label}
                            </button>
                          ))}
                          {onView ? (
                            <button
                              type="button"
                              className="table-primary-action"
                              onClick={() => onView(row)}
                            >
                              {viewLabel}
                            </button>
                          ) : null}
                          {onEdit ? (
                            <button type="button" onClick={() => onEdit(row)}>
                              {editLabel}
                            </button>
                          ) : null}
                          {actions?.map((action) => (
                            <button
                              type="button"
                              className={
                                action.tone === 'danger'
                                  ? 'danger-link'
                                  : undefined
                              }
                              key={action.label}
                              onClick={() => action.onClick(row)}
                            >
                              {action.label}
                            </button>
                          ))}
                        </div>
                      </td>
                    ) : null}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
