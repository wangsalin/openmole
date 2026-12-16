import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsDate,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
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
  PAYMENT_SECRET_REF_PATTERN,
} from '../../../common/secret-ref-policy';

export class ListOrdersDto extends PaginationDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @IsIn(['pending', 'paid', 'cancelled', 'refunded', 'failed'])
  status?: string;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsString()
  orderNo?: string;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  paginated?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  declare sortBy?: string;

  @IsOptional()
  @IsIn(['asc', 'desc'])
  declare sortOrder?: 'asc' | 'desc';
}

export class ExportOrdersDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @IsIn(['pending', 'paid', 'cancelled', 'refunded', 'failed'])
  status?: string;

  @IsOptional()
  @IsString()
  search?: string;

  @IsOptional()
  @IsString()
  orderNo?: string;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(5000)
  limit?: number;
}

export class BillingSummaryQueryDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;
}

export class ListFeaturesDto extends PaginationDto {
  @IsOptional()
  @IsString()
  module?: string;

  @IsOptional()
  @IsIn(['active', 'inactive', 'disabled', 'archived'])
  status?: string;
}

export class CreateFeatureDto {
  @IsString()
  featureKey: string;

  @IsString()
  name: string;

  @IsString()
  module: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsBoolean()
  isMetered?: boolean;

  @IsOptional()
  @IsIn(['active', 'inactive', 'disabled', 'archived'])
  status?: string;
}

export class UpdateFeatureDto {
  @IsOptional()
  @IsString()
  featureKey?: string;

  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  module?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsBoolean()
  isMetered?: boolean;

  @IsOptional()
  @IsIn(['active', 'inactive', 'disabled', 'archived'])
  status?: string;
}

export class ListPlansDto extends PaginationDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsIn(['active', 'inactive', 'disabled', 'archived'])
  status?: string;
}

export class CreatePlanDto {
  @IsString()
  appId: string;

  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  priceMonthly?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  priceYearly?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  giftPoints?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  storageQuotaMb?: number;

  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;

  @IsOptional()
  @IsBoolean()
  isRecommended?: boolean;

  @IsOptional()
  @IsIn(['active', 'inactive', 'disabled', 'archived'])
  status?: string;
}

export class UpdatePlanDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  priceMonthly?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  priceYearly?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  giftPoints?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  storageQuotaMb?: number;

  @IsOptional()
  @IsBoolean()
  isPublic?: boolean;

  @IsOptional()
  @IsBoolean()
  isRecommended?: boolean;

  @IsOptional()
  @IsIn(['active', 'inactive', 'disabled', 'archived'])
  status?: string;
}

export class AttachPlanFeatureDto {
  @IsString()
  featureId: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsString()
  quotaType?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  quotaLimit?: number;

  @IsOptional()
  @IsString()
  resetCycle?: string;
}

export class ListSubscriptionsDto extends PaginationDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @IsIn(['active', 'trialing', 'expired', 'cancelled', 'past_due'])
  status?: string;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  paginated?: boolean;
}

export class CreateSubscriptionDto {
  @IsString()
  appId: string;

  @IsString()
  tenantId: string;

  @IsString()
  planId: string;

  @IsOptional()
  @IsIn(['active', 'trialing', 'expired', 'cancelled', 'past_due'])
  status?: string;

  @Type(() => Date)
  @IsDate()
  startAt: Date;

  @Type(() => Date)
  @IsDate()
  endAt: Date;

  @IsOptional()
  @IsBoolean()
  autoRenew?: boolean;
}

export class OpenSubscriptionDto {
  @IsString()
  tenantId: string;

  @IsString()
  planId: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  months?: number;
}

export class CreateOrderDto {
  @IsString()
  appId: string;

  @IsString()
  tenantId: string;

  @IsOptional()
  @IsString()
  planId?: string;

  @IsOptional()
  @IsString()
  orderNo?: string;

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  amount: number;

  @IsOptional()
  @IsString()
  currency?: string;
}

export class CreateTenantOrderDto {
  @IsString()
  planId: string;

  @IsOptional()
  @IsString()
  currency?: string;
}

export class StartOrderPaymentDto {
  @IsOptional()
  @IsString()
  provider?: string;
}

export class ListPaymentChannelsDto extends PaginationDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsIn(['stripe', 'wechat', 'alipay', 'offline', 'custom'])
  provider?: string;

  @IsOptional()
  @IsIn(['sandbox', 'live'])
  mode?: string;

  @IsOptional()
  @Transform(({ value }) => {
    if (value === true || value === 'true') return true;
    if (value === false || value === 'false') return false;
    return value;
  })
  @IsBoolean()
  enabled?: boolean;
}

export class CreatePaymentChannelDto {
  @IsString()
  appId: string;

  @IsIn(['stripe', 'wechat', 'alipay', 'offline', 'custom'])
  provider: string;

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  displayName: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsIn(['sandbox', 'live'])
  mode?: string;

  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @ValidateIf((_object, value) => value !== '')
  @MaxLength(MAX_SECRET_REF_LENGTH)
  @Matches(PAYMENT_SECRET_REF_PATTERN, {
    message:
      'secretRef must use the PAYMENT_ prefix or an allowed provider prefix',
  })
  secretRef?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Matches(/^\/payment\/webhook\/[a-z0-9_-]+$/i)
  webhookPath?: string;
}

export class UpdatePaymentChannelDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  displayName?: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsIn(['sandbox', 'live'])
  mode?: string;

  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @ValidateIf((_object, value) => value !== '')
  @MaxLength(MAX_SECRET_REF_LENGTH)
  @Matches(PAYMENT_SECRET_REF_PATTERN, {
    message:
      'secretRef must use the PAYMENT_ prefix or an allowed provider prefix',
  })
  secretRef?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  @Matches(/^\/payment\/webhook\/[a-z0-9_-]+$/i)
  webhookPath?: string;
}

export class RefundOrderDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  provider?: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  providerTradeNo?: string;

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason: string;
}

export class RenewSubscriptionDto {
  @IsString()
  @MinLength(8)
  @MaxLength(128)
  idempotencyKey: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(36)
  months?: number;
}

export class UpdateAutoRenewDto {
  @IsBoolean()
  enabled: boolean;
}

export class PaymentWebhookDto {
  @IsString()
  orderNo: string;

  @IsOptional()
  @IsString()
  providerTradeNo?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  providerEventId?: string;

  @IsIn(['succeeded', 'failed', 'refunded'])
  status: 'succeeded' | 'failed' | 'refunded';

  @Type(() => Number)
  @IsNumber()
  @Min(0)
  amount: number;

  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.trim().toUpperCase() : value,
  )
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  months?: number;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  paidAt?: Date;
}
