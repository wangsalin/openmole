import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const SITE_DOMAIN =
  /^(?=.{1,253}$)(?:[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?\.)+[a-zA-Z]{2,63}$/;

export class UpdateSiteSettingsDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  brandName?: string;

  @IsOptional()
  @IsUrl({
    protocols: ['http', 'https'],
    require_protocol: true,
    require_tld: false,
  })
  @MaxLength(2048)
  logoUrl?: string | null;

  @IsOptional()
  @IsUrl({
    protocols: ['http', 'https'],
    require_protocol: true,
    require_tld: false,
  })
  @MaxLength(2048)
  faviconUrl?: string | null;

  @IsOptional()
  @Matches(HEX_COLOR, {
    message: 'primaryColor must be a six-digit hex color',
  })
  primaryColor?: string;

  @IsOptional()
  @Matches(HEX_COLOR, {
    message: 'secondaryColor must be a six-digit hex color',
  })
  secondaryColor?: string;

  @IsOptional()
  @IsString()
  @MaxLength(253)
  siteDomain?: string | null;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  footerText?: string;

  @IsOptional()
  @IsIn(['zh-CN', 'en-US'])
  defaultLocale?: 'zh-CN' | 'en-US';

  @IsOptional()
  @IsString()
  @MaxLength(64)
  timezone?: string;

  @IsOptional()
  @IsBoolean()
  registrationEnabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(1_000_000)
  registrationGiftCredits?: number;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  registrationAppId?: string | null;

  @IsOptional()
  @IsBoolean()
  maintenanceEnabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  maintenanceMessage?: string;
}

export const SITE_DOMAIN_PATTERN = SITE_DOMAIN;
