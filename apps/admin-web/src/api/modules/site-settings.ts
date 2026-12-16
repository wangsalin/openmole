import { apiRequest } from '../../api';
import {
  ActiveContext,
  SiteSettings,
  UpdateSiteSettingsPayload,
} from '../../types';

export function getPublicSiteSettings(signal?: AbortSignal) {
  return apiRequest<SiteSettings>('/public/v1/site-settings', {
    token: '',
    signal,
  });
}

export function getSiteSettings(
  context?: ActiveContext,
  signal?: AbortSignal,
) {
  return apiRequest<SiteSettings>('/admin/v1/system/site-settings', {
    context,
    signal,
  });
}

export function updateSiteSettings(
  payload: UpdateSiteSettingsPayload,
  context?: ActiveContext,
) {
  return apiRequest<SiteSettings>('/admin/v1/system/site-settings', {
    method: 'PATCH',
    body: JSON.stringify(payload),
    context,
  });
}
