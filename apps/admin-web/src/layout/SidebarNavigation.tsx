import { NavLink } from 'react-router-dom';
import {
  fallbackNavigationGroup,
  findNavGroup,
  navigationGroups,
  NavItem,
} from '../shared/config/navigation';
import { useI18n } from '../shared/i18n/I18nContext';
import {
  navigationGroupMessageKey,
  navigationMessageKey,
} from '../shared/i18n/messages';

export function SidebarNavigation({
  items,
  onNavigate,
}: {
  items: NavItem[];
  onNavigate?: () => void;
}) {
  const { t } = useI18n();
  const groupForItem = (item: NavItem) =>
    item.group ?? findNavGroup(item.menuKey) ?? fallbackNavigationGroup;
  const groups = [
    ...navigationGroups,
    ...(items.some(
      (item) => groupForItem(item) === fallbackNavigationGroup,
    )
      ? [{ label: fallbackNavigationGroup, prefixes: [] as string[] }]
      : []),
  ];
  return (
    <nav className="nav-list" aria-label={t('shell.sidebarAria')}>
      {groups.map(({ label }) => {
        const groupItems = items.filter(
          (item) => groupForItem(item) === label,
        );
        if (!groupItems.length) return null;
        const groupMessageKey = navigationGroupMessageKey(label);
        const groupLabel = groupMessageKey ? t(groupMessageKey) : label;

        return (
          <div className="nav-group" role="group" aria-label={groupLabel} key={label}>
            <div className="nav-group-title" aria-hidden="true">
              {groupLabel}
            </div>
            {groupItems.map((item) => {
              const {
                path,
                icon: Icon,
                label: itemLabel,
                localizationPath,
              } = item;
              const messageKey = navigationMessageKey(
                localizationPath ?? path,
              );
              const localizedLabel = messageKey ? t(messageKey) : itemLabel;
              return (
                <NavLink
                  key={path}
                  to={path}
                  end={['/', '/billing', '/system'].includes(path)}
                  aria-label={localizedLabel}
                  title={localizedLabel}
                  onClick={onNavigate}
                >
                  <Icon size={18} aria-hidden="true" />
                  <span>{localizedLabel}</span>
                </NavLink>
              );
            })}
          </div>
        );
      })}
    </nav>
  );
}
