import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  ChevronRight,
  LogOut,
  Menu,
  PanelLeftClose,
  PanelLeftOpen,
  Shield,
  Wrench,
} from "lucide-react";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import {
  Link,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
} from "react-router-dom";
import {
  ApiError,
  loadContexts,
  loadCurrentUser,
  loadMenus,
  loadPermissions,
  logout,
  OPENMOLE_MOCK_MODE,
  switchContext,
} from "../api";
import { getPublicSiteSettings } from "../api/modules/site-settings";
import { useAuth } from "../AuthContext";
import type { FinanceQuickLink } from "../modules/finance/FinanceOverviewPage";
import {
  collectMenuKeys,
  collectMenuPermissions,
  fallbackNavigationGroup,
  findNavGroup,
  findNavItemByPath,
  mergeServerMenusWithNavigation,
} from "../shared/config/navigation";
import { renderRegisteredPage } from "../shared/config/componentRegistry";
import { useI18n } from "../shared/i18n/I18nContext";
import {
  navigationGroupMessageKey,
  navigationMessageKey,
} from "../shared/i18n/messages";
import { applySiteBranding, brandInitial } from "../shared/siteBranding";
import { PermissionProvider } from "../shared/permissions/PermissionContext";
import { AccessState } from "../shared/ui/AccessState";
import { ErrorBanner } from "../shared/ui/ErrorBanner";
import { UiPreferencesControls } from "../shared/ui/UiPreferencesControls";
import { formatError } from "../shared/utils/format";
import { ContextSelect } from "./ContextSelect";
import { MenuSearch } from "./MenuSearch";
import { NotificationBell } from "./NotificationBell";
import { SidebarNavigation } from "./SidebarNavigation";

export function AdminShell() {
  const auth = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const queryClient = useQueryClient();
  const { applyDefaultLocale, locale, t } = useI18n();
  const [contextError, setContextError] = useState<unknown>();
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [mobileDrawerOpen, setMobileDrawerOpen] = useState(false);
  const mobileToggleRef = useRef<HTMLButtonElement>(null);
  const sidebarRef = useRef<HTMLElement>(null);
  const contentRef = useRef<HTMLElement>(null);

  const identity = useQuery({
    queryKey: ["auth", "me", auth.token],
    queryFn: loadCurrentUser,
    enabled: Boolean(auth.token && !auth.user),
    retry: false,
  });
  const contexts = useQuery({
    queryKey: ["contexts", auth.user?.id, auth.token],
    queryFn: loadContexts,
    enabled: Boolean(auth.user),
  });
  const menus = useQuery({
    queryKey: [
      "menus",
      auth.user?.id,
      auth.token,
      auth.activeContext?.appId,
      auth.activeContext?.tenantId,
    ],
    queryFn: () => loadMenus(auth.activeContext),
    enabled: Boolean(auth.user),
    retry: false,
  });
  const permissionSet = useQuery({
    queryKey: [
      "permissions",
      auth.user?.id,
      auth.token,
      auth.activeContext?.appId,
      auth.activeContext?.tenantId,
    ],
    queryFn: () => loadPermissions(auth.activeContext),
    enabled: Boolean(auth.user),
    retry: false,
  });
  const publicSiteSettings = useQuery({
    queryKey: ["public-site-settings"],
    queryFn: ({ signal }) => getPublicSiteSettings(signal),
    staleTime: 60_000,
    retry: false,
  });
  const brandName = publicSiteSettings.data?.brandName || "OpenMole";
  const brandLogoUrl = publicSiteSettings.data?.logoUrl || null;
  useEffect(() => {
    const defaultLocale = publicSiteSettings.data?.defaultLocale;
    if (defaultLocale === "zh-CN" || defaultLocale === "en-US") {
      applyDefaultLocale(defaultLocale);
    }
  }, [applyDefaultLocale, publicSiteSettings.data?.defaultLocale]);
  useEffect(() => {
    applySiteBranding(publicSiteSettings.data, locale);
  }, [locale, publicSiteSettings.data]);
  const allowedMenuKeys = useMemo(
    () => collectMenuKeys(menus.data ?? []),
    [menus.data],
  );
  const allowedPermissionKeys = useMemo(
    () => collectMenuPermissions(menus.data ?? []),
    [menus.data],
  );
  // 加载期间按菜单权限收紧，仅在接口失败时放行以兼容旧环境与 Mock。
  const permissionSetProvided = permissionSet.isError
    ? false
    : permissionSet.isSuccess
      ? Boolean(permissionSet.data)
      : true;
  const operationPermissionKeys = useMemo(
    () =>
      new Set(
        permissionSet.data?.permissions ?? allowedPermissionKeys,
      ),
    [allowedPermissionKeys, permissionSet.data],
  );
  const roleIsPlatformSuperAdmin = auth.roles.some(
    (role) =>
      role.roleKey === "platform_super_admin" &&
      role.dataScope === "platform" &&
      (role.tenantId ?? null) === null,
  );
  const isPlatformSuperAdmin =
    roleIsPlatformSuperAdmin || permissionSet.data?.isSuperAdmin === true;
  const isFinanceOperator = auth.roles.some((role) =>
    ["platform_finance", "finance_admin"].includes(role.roleKey),
  );
  const visibleNavItems = useMemo(
    () =>
      mergeServerMenusWithNavigation(
        menus.data ?? [],
        allowedPermissionKeys,
        isPlatformSuperAdmin,
      ),
    [allowedPermissionKeys, isPlatformSuperAdmin, menus.data],
  );
  const visiblePaths = useMemo(
    () => new Set(visibleNavItems.map((item) => item.path)),
    [visibleNavItems],
  );
  const routeEntries = useMemo(() => {
    const seen = new Set<string>();
    return visibleNavItems.flatMap((item) =>
      [item.path, ...(item.aliases ?? [])].flatMap((path) => {
        if (seen.has(path)) return [];
        seen.add(path);
        return [{ path, item }];
      }),
    );
  }, [visibleNavItems]);
  const hasRootRoute = routeEntries.some(({ path }) => path === "/");
  const financeQuickLinks = useMemo<FinanceQuickLink[]>(() => {
    const descriptions: Record<string, string> =
      locale === "en-US"
        ? {
            "/finance/pricing": "Manage plan credit rules and recharge packs",
            "/finance/wallets": "Review balances, ledger entries, and adjustments",
            "/billing/orders": "Filter, export, and reconcile payments",
            "/billing/subscriptions": "Review renewals and expiring subscriptions",
            "/finance/payments": "Configure payment channels and run health checks",
            "/billing": "Manage plans, prices, and features",
            "/tenants": "Review tenant billing context",
          }
        : {
            "/finance/pricing": "维护套餐扣点矩阵与点数充值包",
            "/finance/wallets": "核对点数余额、流水并处理人工调账",
            "/billing/orders": "筛选、导出并核对支付流水",
            "/billing/subscriptions": "查看续费与到期订阅",
            "/finance/payments": "配置支付渠道并执行完整性自检",
            "/billing": "维护套餐、价格与功能项",
            "/tenants": "查看租户账单上下文",
          };
    return visibleNavItems.flatMap((item) => {
      const semanticPath = item.localizationPath ?? item.path;
      if (!(semanticPath in descriptions)) return [];
      const messageKey = navigationMessageKey(semanticPath);
      return [
        {
          path: item.path,
          label: messageKey ? t(messageKey) : item.label,
          description: descriptions[semanticPath],
          icon: item.icon,
        },
      ];
    });
  }, [locale, t, visibleNavItems]);
  const contextSwitch = useMutation({
    mutationFn: switchContext,
    onMutate: () => setContextError(undefined),
    onSuccess: async (session) => {
      await queryClient.cancelQueries();
      queryClient.clear();
      auth.signIn(session);
      navigate("/");
    },
    onError: (error) => setContextError(error),
  });

  useEffect(() => {
    if (identity.data && !auth.user) auth.restoreIdentity(identity.data);
  }, [auth.restoreIdentity, auth.user, identity.data]);

  useEffect(() => {
    if (identity.error instanceof ApiError && identity.error.status === 401) {
      auth.signOut();
      queryClient.clear();
    }
  }, [auth.signOut, auth.token, identity.error, queryClient]);

  useEffect(() => {
    setMobileDrawerOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    if (!mobileDrawerOpen) return;
    sidebarRef.current?.querySelector<HTMLAnchorElement>("nav a")?.focus();
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape" && !event.defaultPrevented) {
        setMobileDrawerOpen(false);
        mobileToggleRef.current?.focus();
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [mobileDrawerOpen]);

  async function onLogout() {
    await logout().catch(() => undefined);
    queryClient.clear();
    auth.signOut();
    navigate("/");
  }

  if (!auth.user) {
    if (identity.isError) {
      return (
        <main className="login-screen">
          <section className="login-panel">
            <h1>{t("shell.restoreFailed")}</h1>
            <p>{formatError(identity.error, locale)}</p>
            <button
              type="button"
              className="primary-button"
              onClick={() => {
                if (
                  identity.error instanceof ApiError &&
                  identity.error.status === 401
                ) {
                  auth.signOut();
                } else {
                  void identity.refetch();
                }
              }}
            >
              {identity.error instanceof ApiError &&
              identity.error.status === 401
                ? t("shell.returnToLogin")
                : t("common.retry")}
            </button>
          </section>
        </main>
      );
    }
    return (
      <main className="login-screen">
        <p>{t("shell.loadingIdentity")}</p>
      </main>
    );
  }

  if (menus.isError) {
    return (
      <main className="login-screen">
        <section className="login-panel">
          <h1>{t("shell.menuLoadFailed")}</h1>
          <p>{formatError(menus.error, locale)}</p>
          <button
            type="button"
            className="primary-button"
            onClick={() => void menus.refetch()}
          >
            {t("common.retry")}
          </button>
          <button
            type="button"
            className="ghost-button"
            onClick={() => void onLogout()}
          >
            {t("shell.logout")}
          </button>
        </section>
      </main>
    );
  }

  if (menus.isPending || permissionSet.isPending) {
    return (
      <main className="login-screen">
        <p>{t("shell.loadingPermissions")}</p>
      </main>
    );
  }

  const currentContext = contexts.data?.find(
    (context) =>
      context.membership.appId === auth.activeContext?.appId &&
      (context.membership.tenantId ?? null) ===
        (auth.activeContext?.tenantId ?? null),
  );
  const activeNavItem = findNavItemByPath(
    location.pathname,
    visibleNavItems,
  );
  const activeGroup = activeNavItem
    ? activeNavItem.group ??
      findNavGroup(activeNavItem.menuKey) ??
      fallbackNavigationGroup
    : undefined;
  const activeNavKey = navigationMessageKey(
    activeNavItem?.localizationPath ??
      activeNavItem?.path ??
      location.pathname,
  );
  const activeGroupKey = activeGroup
    ? navigationGroupMessageKey(activeGroup)
    : undefined;
  const activeNavLabel = activeNavKey
    ? t(activeNavKey)
    : activeNavItem?.label ?? t("shell.controlPanel");
  const activeGroupLabel = activeGroupKey ? t(activeGroupKey) : activeGroup;
  const pageRenderContext = {
    activeContext: auth.activeContext,
    allowedMenuKeys,
    allowedPermissionKeys,
    visiblePaths,
    isPlatformSuperAdmin,
    operationPermissionKeys,
    permissionSetProvided,
    isFinanceOperator,
    financeQuickLinks,
    locale,
  };

  return (
    <PermissionProvider
      permissionKeys={operationPermissionKeys}
      permissionSetProvided={permissionSetProvided}
      isPlatformSuperAdmin={isPlatformSuperAdmin}
    >
      <div
        className={`app-shell ios-shell${sidebarCollapsed ? " sidebar-collapsed" : ""}`}
      >
      {mobileDrawerOpen ? (
        <div
          className="sidebar-backdrop"
          aria-hidden="true"
          onClick={() => setMobileDrawerOpen(false)}
        />
      ) : null}
      <aside
        ref={sidebarRef}
        className={`sidebar${mobileDrawerOpen ? " mobile-open" : ""}`}
        aria-label={t("shell.sidebarAria")}
        data-ui-surface="sidebar"
      >
        <div className="sidebar-brand">
          {brandLogoUrl ? (
            <img className="brand-logo" src={brandLogoUrl} alt="" />
          ) : (
            <span className="brand-mark">{brandInitial(brandName)}</span>
          )}
          <div className="sidebar-brand-text">
            <strong>{brandName}</strong>
            <span>{t("shell.controlPlane")}</span>
          </div>
        </div>
        <SidebarNavigation
          items={visibleNavItems}
          onNavigate={() => {
            if (mobileDrawerOpen) {
              setMobileDrawerOpen(false);
              contentRef.current?.focus();
            }
          }}
        />
      </aside>
      <div className="main-column">
        <header className="topbar" data-ui-surface="toolbar">
          <button
            ref={mobileToggleRef}
            type="button"
            className="icon-button mobile-nav-toggle"
            aria-label={t("shell.expandNavigation")}
            aria-expanded={mobileDrawerOpen}
            onClick={() => setMobileDrawerOpen((prev) => !prev)}
          >
            <Menu size={18} />
          </button>
          <button
            type="button"
            className="icon-button desktop-collapse-toggle"
            aria-label={
              sidebarCollapsed
                ? t("shell.expandSidebar")
                : t("shell.collapseSidebar")
            }
            title={
              sidebarCollapsed
                ? t("shell.expandSidebar")
                : t("shell.collapseSidebar")
            }
            onClick={() => setSidebarCollapsed((prev) => !prev)}
          >
            {sidebarCollapsed ? (
              <PanelLeftOpen size={18} />
            ) : (
              <PanelLeftClose size={18} />
            )}
          </button>

          <nav className="breadcrumbs" aria-label={t("shell.breadcrumbs")}>
            <Link to="/" className="breadcrumb-root">
              {brandName}
            </Link>
            {activeGroup ? (
              <>
                <ChevronRight
                  size={14}
                  className="breadcrumb-sep"
                  aria-hidden="true"
                />
                <span className="breadcrumb-group">{activeGroupLabel}</span>
              </>
            ) : null}
            <ChevronRight
              size={14}
              className="breadcrumb-sep"
              aria-hidden="true"
            />
            <strong className="breadcrumb-page">
              {activeNavLabel}
            </strong>
          </nav>

          <div className="topbar-right">
            {OPENMOLE_MOCK_MODE ? (
              <span
                className="mock-runtime-badge"
                data-testid="mock-runtime-badge"
                title="当前页面使用浏览器内演示数据，不会请求后端 API"
              >
                MOCK 数据
              </span>
            ) : null}
            <UiPreferencesControls compact />
            <MenuSearch
              key={`${auth.activeContext?.appId ?? ""}:${auth.activeContext?.tenantId ?? ""}`}
              items={visibleNavItems}
              onSelect={(path) => {
                setMobileDrawerOpen(false);
                navigate(path);
                contentRef.current?.focus();
              }}
            />
            <NotificationBell
              enabled={
                isPlatformSuperAdmin ||
                allowedMenuKeys.has("notification.center") ||
                operationPermissionKeys.has("notification.read")
              }
            />
            <div
              className="workspace-context-label"
              aria-label={t("shell.currentWorkspace")}
            >
              <span>{currentContext?.app?.name ?? "OpenMole"}</span>
              <span aria-hidden="true">/</span>
              <strong>
                {currentContext?.tenant?.name ??
                  (auth.activeContext?.tenantId
                    ? t("common.tenant")
                    : t("common.platform"))}
              </strong>
            </div>
            <ContextSelect
              contexts={contexts.data ?? []}
              activeContext={auth.activeContext}
              loading={contexts.isPending}
              switching={contextSwitch.isPending}
              disabled={contexts.isError}
              onChange={(context) => contextSwitch.mutate(context)}
            />
            <Link
              to="/security"
              className="user-chip user-chip-link"
              title={t("nav.security")}
              aria-label={t("shell.personalSecurityAria", {
                name:
                  auth.user?.displayName ??
                  auth.user?.email ??
                  t("shell.adminFallback"),
              })}
            >
              <Shield size={14} aria-hidden="true" />
              <span>
                {auth.user?.displayName ??
                  auth.user?.email ??
                  t("shell.adminFallback")}
              </span>
            </Link>
            <button
              className="icon-button"
              onClick={onLogout}
              title={t("shell.logout")}
              aria-label={t("shell.logout")}
            >
              <LogOut size={18} />
            </button>
          </div>
        </header>
        <main ref={contentRef} className="content" tabIndex={-1}>
          {publicSiteSettings.data?.maintenanceEnabled ? (
            <div className="maintenance-banner" role="status">
              <Wrench size={18} />
              <span>
                <strong>
                  {locale === "en-US"
                    ? "Maintenance mode is active"
                    : "站点处于维护模式"}
                </strong>
                <small>
                  {publicSiteSettings.data.maintenanceMessage ||
                    (locale === "en-US"
                      ? "Only recovery and site-setting endpoints remain available."
                      : "当前仅保留管理员恢复与站点设置接口。")}
                </small>
              </span>
              {isPlatformSuperAdmin ? (
                <Link to="/system">
                  {locale === "en-US"
                    ? "Open site settings"
                    : "打开站点设置"}
                </Link>
              ) : null}
            </div>
          ) : null}
          {contexts.isError ? (
            <section className="panel">
              <p>{t("shell.workspaceLoadFailed")}</p>
              <ErrorBanner error={contexts.error} />
              <button
                type="button"
                className="ghost-button"
                onClick={() => void contexts.refetch()}
              >
                {t("common.retry")}
              </button>
            </section>
          ) : null}
          {contextError ? (
            <section className="panel">
              <p>{t("shell.workspaceSwitchFailed")}</p>
              <ErrorBanner error={contextError} />
            </section>
          ) : null}
          <Suspense
            fallback={
              <div className="page-loading" role="status" aria-live="polite">
                {t("shell.loadingPage")}
              </div>
            }
          >
            <Routes
              key={`${auth.activeContext?.appId ?? ""}:${auth.activeContext?.tenantId ?? ""}`}
            >
              {!hasRootRoute ? (
                <Route
                  path="/"
                  element={
                    visibleNavItems[0] ? (
                      <Navigate to={visibleNavItems[0].path} replace />
                    ) : (
                      <AccessState
                        title={t("shell.noPagesTitle")}
                        message={t("shell.noPagesMessage")}
                      />
                    )
                  }
                />
              ) : null}
              {routeEntries.map(({ path, item }) => (
                <Route
                  key={path}
                  path={path}
                  element={renderRegisteredPage(item, pageRenderContext)}
                />
              ))}
              {routeEntries.some(({ path }) => path === "/security") ? null : (
                <Route
                  path="/security"
                  element={renderRegisteredPage(
                    {
                      path: "/security",
                      menuKey: "security",
                      componentKey: "security",
                      label: t("nav.security"),
                      icon: Shield,
                    },
                    pageRenderContext,
                  )}
                />
              )}
              <Route
                path="*"
                element={
                  <AccessState
                    title={t("shell.noAccessTitle")}
                    message={t("shell.noAccessMessage")}
                  />
                }
              />
            </Routes>
          </Suspense>
        </main>
      </div>
      </div>
    </PermissionProvider>
  );
}
