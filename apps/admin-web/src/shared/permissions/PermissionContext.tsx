import React, {
  createContext,
  useContext,
  useMemo,
  type ReactNode,
} from 'react';

export interface PermissionSnapshot {
  permissionKeys?: Iterable<string> | null;
  permissionSetProvided?: boolean;
  isPlatformSuperAdmin?: boolean;
}

export interface PermissionChecker {
  can(permissionKey: string): boolean;
  canAny(permissionKeys: readonly string[]): boolean;
  canAll(permissionKeys: readonly string[]): boolean;
  isPlatformSuperAdmin: boolean;
  permissionSetProvided: boolean;
}

function normalizePermissionSet(
  permissionKeys?: Iterable<string> | null,
): ReadonlySet<string> | undefined {
  if (!permissionKeys) return undefined;
  return permissionKeys instanceof Set
    ? permissionKeys
    : new Set(permissionKeys);
}

export function createPermissionChecker(
  snapshot: PermissionSnapshot = {},
): PermissionChecker {
  const permissionSet = normalizePermissionSet(snapshot.permissionKeys);
  const isPlatformSuperAdmin = Boolean(snapshot.isPlatformSuperAdmin);
  const permissionSetProvided =
    snapshot.permissionSetProvided ?? permissionSet !== undefined;

  function can(permissionKey: string) {
    if (!permissionKey) return false;
    if (isPlatformSuperAdmin) return true;
    if (!permissionSetProvided) return true;
    return permissionSet?.has(permissionKey) ?? false;
  }

  return {
    can,
    canAny: (permissionKeys) =>
      permissionKeys.length > 0 && permissionKeys.some((key) => can(key)),
    canAll: (permissionKeys) => permissionKeys.every((key) => can(key)),
    isPlatformSuperAdmin,
    permissionSetProvided,
  };
}

export function isPermissionGranted(
  permissionKey: string,
  snapshot: PermissionSnapshot = {},
) {
  return createPermissionChecker(snapshot).can(permissionKey);
}

const PermissionContext = createContext<PermissionChecker>(
  createPermissionChecker({ permissionSetProvided: false }),
);

export interface PermissionProviderProps extends PermissionSnapshot {
  children: ReactNode;
}

export function PermissionProvider({
  permissionKeys,
  permissionSetProvided,
  isPlatformSuperAdmin,
  children,
}: PermissionProviderProps) {
  const value = useMemo(
    () =>
      createPermissionChecker({
        permissionKeys,
        permissionSetProvided,
        isPlatformSuperAdmin,
      }),
    [isPlatformSuperAdmin, permissionKeys, permissionSetProvided],
  );

  return (
    <PermissionContext.Provider value={value}>
      {children}
    </PermissionContext.Provider>
  );
}

export function usePermissions() {
  return useContext(PermissionContext);
}
