import { useQuery } from '@tanstack/react-query';
import { Bell } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { getUnreadNotificationCount } from '../api/modules/notifications';
import { useAuth } from '../AuthContext';
import { useI18n } from '../shared/i18n/I18nContext';

export function NotificationBell({ enabled }: { enabled: boolean }) {
  const auth = useAuth();
  const { t } = useI18n();
  const navigate = useNavigate();
  const query = useQuery({
    queryKey: [
      'notifications',
      'unread-count',
      auth.user?.id,
      auth.activeContext?.appId,
      auth.activeContext?.tenantId,
    ],
    queryFn: () => getUnreadNotificationCount(auth.activeContext),
    enabled: enabled && Boolean(auth.user),
    retry: false,
    staleTime: 30_000,
  });
  const count = query.data?.count ?? 0;

  if (!enabled) return null;

  return (
    <button
      type="button"
      className="icon-button notification-bell"
      aria-label={
        count
          ? t('notification.unreadAria', { count })
          : t('notification.center')
      }
      title={
        count
          ? t('notification.unreadTitle', { count })
          : t('notification.center')
      }
      onClick={() => navigate('/notifications')}
    >
      <Bell size={18} />
      {count > 0 ? (
        <span className="notification-bell-badge" aria-hidden="true">
          {count > 99 ? '99+' : count}
        </span>
      ) : null}
    </button>
  );
}
