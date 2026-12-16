export type ListSortDirection = 'asc' | 'desc';

export interface ListSortQuery {
  sortBy?: string;
  sortOrder?: ListSortDirection;
}

export interface ResolvedListSort<T extends string> {
  field: T | 'id';
  direction: ListSortDirection;
}

export function resolveWhitelistedListSort<T extends string>(
  query: ListSortQuery,
  whitelist: readonly T[],
  fallback: { field: T; direction: ListSortDirection },
): ResolvedListSort<T>[] {
  const requestedField = query.sortBy?.trim();
  const isAllowed =
    requestedField !== undefined &&
    (whitelist as readonly string[]).includes(requestedField);
  const field = isAllowed ? (requestedField as T) : fallback.field;
  const direction = isAllowed
    ? query.sortOrder === 'asc'
      ? 'asc'
      : 'desc'
    : fallback.direction;

  return field === 'id'
    ? [{ field, direction }]
    : [
        { field, direction },
        { field: 'id', direction },
      ];
}
