import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Optional,
} from '@nestjs/common';
import {
  AuthenticatedRequest,
  TenantContext,
} from '../../common/types/authenticated-request';
import { AuditService } from '../audit/audit.service';
import { AuthPolicyService } from '../auth/auth-policy.service';
import { PrismaService } from '../prisma/prisma.service';
import {
  SITE_DOMAIN_PATTERN,
  UpdateSiteSettingsDto,
} from './dto/site-settings.dto';

export interface SiteSettings {
  brandName: string;
  logoUrl: string | null;
  faviconUrl: string | null;
  primaryColor: string;
  secondaryColor: string;
  siteDomain: string | null;
  footerText: string;
  defaultLocale: 'zh-CN' | 'en-US';
  timezone: string;
  registrationEnabled: boolean;
  registrationGiftCredits: number;
  registrationAppId: string | null;
  maintenanceEnabled: boolean;
  maintenanceMessage: string;
  updatedAt: string | null;
}

export const DEFAULT_SITE_SETTINGS: SiteSettings = {
  brandName: 'OpenMole',
  logoUrl: null,
  faviconUrl: null,
  primaryColor: '#1f6f6b',
  secondaryColor: '#18212f',
  siteDomain: null,
  footerText: 'OpenMole · Multi-tenant SaaS control plane',
  defaultLocale: 'zh-CN',
  timezone: 'Asia/Shanghai',
  registrationEnabled: false,
  registrationGiftCredits: 0,
  registrationAppId: null,
  maintenanceEnabled: false,
  maintenanceMessage: '系统正在维护，请稍后再试。',
  updatedAt: null,
};

const SETTING_KEY = 'site.branding';
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

@Injectable()
export class SiteSettingsService {
  private maintenanceCache:
    | {
        expiresAt: number;
        value: {
          maintenanceEnabled: boolean;
          maintenanceMessage: string;
        };
      }
    | undefined;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    @Optional() private readonly authPolicy?: AuthPolicyService,
  ) {}

  async publicSettings(): Promise<SiteSettings> {
    return this.read();
  }

  async adminSettings(): Promise<SiteSettings> {
    return this.read();
  }

  async publicStatus() {
    const settings = await this.read();
    return {
      brandName: settings.brandName,
      maintenanceEnabled: settings.maintenanceEnabled,
      maintenanceMessage: settings.maintenanceMessage,
      registrationEnabled:
        settings.registrationEnabled &&
        Boolean(settings.registrationAppId),
      registrationAppConfigured: Boolean(settings.registrationAppId),
    };
  }

  async getMaintenanceState() {
    const now = Date.now();
    if (this.maintenanceCache && this.maintenanceCache.expiresAt > now) {
      return this.maintenanceCache.value;
    }
    const settings = await this.read();
    const value = {
      maintenanceEnabled: settings.maintenanceEnabled,
      maintenanceMessage: settings.maintenanceMessage,
    };
    this.maintenanceCache = {
      expiresAt: now + 3_000,
      value,
    };
    return value;
  }

  async update(
    body: UpdateSiteSettingsDto,
    tenantContext: TenantContext,
    request: AuthenticatedRequest,
  ): Promise<SiteSettings> {
    if (!tenantContext.isSuperAdmin) {
      throw new ForbiddenException(
        'Only a platform super administrator can update site branding',
      );
    }

    const current = await this.read();
    const registrationEnabled =
      body.registrationEnabled ?? current.registrationEnabled;
    const patch = Object.fromEntries(
      Object.entries(body).filter(
        ([key, value]) =>
          key !== 'registrationEnabled' && value !== undefined,
      ),
    );
    const next = this.normalize({ ...current, ...patch });
    if (registrationEnabled && !next.registrationAppId) {
      throw new BadRequestException(
        'A registration target app is required before enabling registration',
      );
    }
    if (next.registrationAppId) {
      const registrationApp = await this.prisma.app.findFirst({
        where: { id: next.registrationAppId, status: 'active', deletedAt: null },
        select: { id: true },
      });
      if (!registrationApp) {
        throw new BadRequestException(
          'Registration target app must be active',
        );
      }
    }

    if (
      this.authPolicy &&
      body.registrationEnabled !== undefined &&
      body.registrationEnabled !== current.registrationEnabled
    ) {
      await this.authPolicy.updatePolicy(
        { registrationEnabled: body.registrationEnabled },
        tenantContext,
        request,
      );
    }

    const saved = await this.prisma.$transaction(async (transaction) => {
      const existing = await transaction.setting.findFirst({
        where: { appId: null, tenantId: null, key: SETTING_KEY },
      });
      if (existing) {
        return transaction.setting.update({
          where: { id: existing.id },
          data: {
            value: this.toStoredValue(next) as never,
            scope: 'system',
          },
        });
      }
      return transaction.setting.create({
        data: {
          appId: null,
          tenantId: null,
          key: SETTING_KEY,
          value: this.toStoredValue(next) as never,
          scope: 'system',
        },
      });
    });

    await this.audit.write({
      appId: null,
      tenantId: null,
      userId: tenantContext.userId,
      action: 'system.branding.update',
      resource: 'site-settings',
      resourceId: saved.id,
      ip: request.ip,
      userAgent: request.get?.('user-agent'),
      before: this.toStoredValue(current),
      after: this.toStoredValue(next),
    });

    this.maintenanceCache = undefined;
    return {
      ...next,
      registrationEnabled: this.authPolicy
        ? (await this.authPolicy.getStoredPolicy()).registrationEnabled
        : registrationEnabled,
      updatedAt: saved.updatedAt.toISOString(),
    };
  }

  private async read(): Promise<SiteSettings> {
    const setting = await this.prisma.setting.findFirst({
      where: { appId: null, tenantId: null, key: SETTING_KEY },
    });
    if (!setting || !setting.value || typeof setting.value !== 'object') {
      return this.applyRegistrationPolicy({ ...DEFAULT_SITE_SETTINGS });
    }

    let settings: SiteSettings;
    try {
      settings = this.normalize({
        ...DEFAULT_SITE_SETTINGS,
        ...(setting.value as Partial<SiteSettings>),
        updatedAt: setting.updatedAt.toISOString(),
      });
    } catch {
      settings = {
        ...DEFAULT_SITE_SETTINGS,
        updatedAt: setting.updatedAt.toISOString(),
      };
    }
    return this.applyRegistrationPolicy(settings);
  }

  private async applyRegistrationPolicy(settings: SiteSettings) {
    if (this.authPolicy) {
      settings.registrationEnabled = (
        await this.authPolicy.getStoredPolicy()
      ).registrationEnabled;
    }
    return settings;
  }

  private normalize(input: SiteSettings): SiteSettings {
    const brandName = String(input.brandName ?? '').trim();
    if (!brandName || brandName.length > 80) {
      throw new BadRequestException('Brand name must contain 1 to 80 characters');
    }

    const primaryColor = String(input.primaryColor ?? '').trim();
    const secondaryColor = String(input.secondaryColor ?? '').trim();
    if (!HEX_COLOR.test(primaryColor) || !HEX_COLOR.test(secondaryColor)) {
      throw new BadRequestException('Brand colors must use six-digit hex values');
    }

    const siteDomain = this.optionalString(input.siteDomain);
    if (siteDomain && !SITE_DOMAIN_PATTERN.test(siteDomain)) {
      throw new BadRequestException(
        'Site domain must be a hostname without protocol or path',
      );
    }

    const timezone = String(input.timezone ?? '').trim();
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format();
    } catch {
      throw new BadRequestException('Timezone is not a valid IANA timezone');
    }

    const defaultLocale = input.defaultLocale;
    if (defaultLocale !== 'zh-CN' && defaultLocale !== 'en-US') {
      throw new BadRequestException('Default locale must be zh-CN or en-US');
    }

    const giftCredits = Number(input.registrationGiftCredits);
    if (
      !Number.isInteger(giftCredits) ||
      giftCredits < 0 ||
      giftCredits > 1_000_000
    ) {
      throw new BadRequestException(
        'Registration gift credits must be an integer from 0 to 1000000',
      );
    }

    return {
      brandName,
      logoUrl: this.optionalUrl(input.logoUrl, 'Logo URL'),
      faviconUrl: this.optionalUrl(input.faviconUrl, 'Favicon URL'),
      primaryColor: primaryColor.toLowerCase(),
      secondaryColor: secondaryColor.toLowerCase(),
      siteDomain: siteDomain?.toLowerCase() ?? null,
      footerText: String(input.footerText ?? '').trim().slice(0, 500),
      defaultLocale,
      timezone,
      registrationEnabled: Boolean(input.registrationEnabled),
      registrationGiftCredits: giftCredits,
      registrationAppId: this.optionalString(input.registrationAppId),
      maintenanceEnabled: Boolean(input.maintenanceEnabled),
      maintenanceMessage: String(input.maintenanceMessage ?? '')
        .trim()
        .slice(0, 1000),
      updatedAt: input.updatedAt ?? null,
    };
  }

  private optionalString(value: unknown) {
    const normalized = String(value ?? '').trim();
    return normalized || null;
  }

  private optionalUrl(value: unknown, label: string) {
    const normalized = this.optionalString(value);
    if (!normalized) return null;
    let url: URL;
    try {
      url = new URL(normalized);
    } catch {
      throw new BadRequestException(`${label} must be an absolute URL`);
    }
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
      throw new BadRequestException(
        `${label} must use HTTP(S) without embedded credentials`,
      );
    }
    return url.toString();
  }

  private toStoredValue(settings: SiteSettings) {
    const {
      updatedAt: _updatedAt,
      registrationEnabled: _registrationEnabled,
      ...stored
    } = settings;
    return stored;
  }
}
