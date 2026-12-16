export function PaginationBar({
  page,
  itemCount,
  total,
  pageSize,
  pageSizeOptions,
  onPageChange,
  onPageSizeChange,
  disablePrev,
  disableNext,
  ariaLabel = '分页',
  className = 'list-pagination',
  showCount = false,
}: {
  page: number;
  itemCount?: number;
  total?: number;
  pageSize?: number;
  pageSizeOptions?: number[];
  onPageChange(nextPage: number): void;
  onPageSizeChange?(nextSize: number): void;
  disablePrev: boolean;
  disableNext: boolean;
  ariaLabel?: string;
  className?: string;
  showCount?: boolean;
}) {
  return (
    <div className={className} aria-label={ariaLabel}>
      {pageSize !== undefined && pageSizeOptions?.length && onPageSizeChange ? (
        <label>
          每页
          <select
            value={pageSize}
            onChange={(event) => onPageSizeChange(Number(event.target.value))}
          >
            {pageSizeOptions.map((size) => (
              <option key={size} value={size}>
                {size} 条
              </option>
            ))}
          </select>
        </label>
      ) : null}
      <span role={showCount ? 'status' : undefined}>
        第 {page} 页
        {showCount && itemCount !== undefined
          ? ` · 本页 ${itemCount} 条`
          : ''}
        {total !== undefined ? ` · 共 ${total} 条` : ''}
      </span>
      <button
        type="button"
        className="ghost-button"
        disabled={disablePrev}
        onClick={() => onPageChange(page - 1)}
      >
        上一页
      </button>
      <button
        type="button"
        className="ghost-button"
        disabled={disableNext}
        onClick={() => onPageChange(page + 1)}
      >
        下一页
      </button>
    </div>
  );
}
