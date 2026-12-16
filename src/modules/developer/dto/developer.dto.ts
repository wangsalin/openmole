import { Type } from 'class-transformer';
import {
  ArrayNotEmpty,
  IsArray,
  IsDate,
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
  ValidateIf,
} from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import {
  MAX_SECRET_REF_LENGTH,
  WEBHOOK_SECRET_REF_PATTERN,
} from '../../../common/secret-ref-policy';
import { ALLOWED_API_KEY_SCOPES } from '../api-key-scopes';
import { ALLOWED_WEBHOOK_EVENTS } from '../webhook-events';

const commonStatuses = ['active', 'inactive', 'disabled', 'archived'];

export class ListApiKeysDto extends PaginationDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @IsIn(commonStatuses)
  status?: string;
}

export class CreateApiKeyDto {
  @IsString()
  appId: string;

  @IsString()
  tenantId: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name: string;

  @IsArray()
  @ArrayNotEmpty()
  @IsIn(ALLOWED_API_KEY_SCOPES, { each: true })
  scopes: string[];

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  expiresAt?: Date;
}

export class RotateApiKeyDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @IsIn(ALLOWED_API_KEY_SCOPES, { each: true })
  scopes?: string[];

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  expiresAt?: Date;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(604_800)
  overlapSeconds?: number;
}

export class ListWebhooksDto extends PaginationDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @IsIn(commonStatuses)
  status?: string;
}

export class CreateWebhookDto {
  @IsString()
  appId: string;

  @IsString()
  tenantId: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  name: string;

  @IsUrl({
    protocols: ['http', 'https'],
    require_protocol: true,
    require_tld: false,
  })
  url: string;

  @IsOptional()
  @IsString()
  @ValidateIf((_object, value) => value !== '' && value !== null)
  @MaxLength(MAX_SECRET_REF_LENGTH)
  @Matches(WEBHOOK_SECRET_REF_PATTERN, {
    message: 'secretRef must use the WEBHOOK_ prefix',
  })
  secretRef?: string;

  @IsArray()
  @ArrayNotEmpty()
  @IsIn(ALLOWED_WEBHOOK_EVENTS, { each: true })
  events: string[];
}

export class UpdateWebhookDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsUrl({
    protocols: ['http', 'https'],
    require_protocol: true,
    require_tld: false,
  })
  url?: string;

  @IsOptional()
  @IsString()
  @ValidateIf((_object, value) => value !== '')
  @MaxLength(MAX_SECRET_REF_LENGTH)
  @Matches(WEBHOOK_SECRET_REF_PATTERN, {
    message: 'secretRef must use the WEBHOOK_ prefix',
  })
  secretRef?: string | null;

  @IsOptional()
  @IsArray()
  @ArrayNotEmpty()
  @IsIn(ALLOWED_WEBHOOK_EVENTS, { each: true })
  events?: string[];

  @IsOptional()
  @IsIn(['active', 'disabled'])
  status?: 'active' | 'disabled';
}

export class DeleteWebhookDto {
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason: string;
}

export class RotateWebhookSecretDto {
  @IsString()
  @MaxLength(MAX_SECRET_REF_LENGTH)
  @Matches(WEBHOOK_SECRET_REF_PATTERN, {
    message: 'secretRef must use the WEBHOOK_ prefix',
  })
  secretRef: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(604_800)
  overlapSeconds?: number;
}

export class ListWebhookDeliveriesDto extends PaginationDto {
  @IsOptional()
  @IsIn(['pending', 'succeeded', 'failed'])
  status?: string;

  @IsOptional()
  @IsString()
  eventType?: string;
}
