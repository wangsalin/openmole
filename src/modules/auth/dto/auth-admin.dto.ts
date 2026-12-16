import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';

export class OAuthProviderDto {
  @IsString()
  @Matches(/^[a-z][a-z0-9_-]{1,31}$/)
  provider: string;

  @IsBoolean()
  enabled: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  clientId?: string;

  @IsOptional()
  @ValidateIf((_object, value) => value !== null)
  @IsString()
  @MaxLength(2048)
  clientSecret?: string | null;

  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  scopes?: string[];

  @IsOptional()
  @IsString()
  @MaxLength(2048)
  redirectUri?: string;
}

export class UpdateAuthPolicyDto {
  @IsOptional()
  @IsBoolean()
  emailPasswordEnabled?: boolean;

  @IsOptional()
  @IsBoolean()
  registrationEnabled?: boolean;

  @IsOptional()
  @IsInt()
  @Min(8)
  @Max(72)
  passwordMinLength?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  loginLockoutThreshold?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(1440)
  loginLockoutMinutes?: number;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(720)
  sessionHours?: number;

  @IsOptional()
  @IsIn(['disabled', 'optional', 'required'])
  mfaPolicy?: 'disabled' | 'optional' | 'required';

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => OAuthProviderDto)
  oauthProviders?: OAuthProviderDto[];
}

export class ListSessionsDto extends PaginationDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @IsString()
  userId?: string;

  @IsOptional()
  @IsIn(['active', 'stale', 'revoked', 'expired', 'all'])
  status?: 'active' | 'stale' | 'revoked' | 'expired' | 'all';
}

export class RevokeAllSessionsDto {
  @IsString()
  userId: string;

  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;
}
