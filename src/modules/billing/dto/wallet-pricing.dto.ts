import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  NotEquals,
  ValidateNested,
} from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import {
  MAX_RECHARGE_GIFT_RATE,
  MAX_WALLET_POINTS,
} from '../../../common/wallet-points-policy';

export class ListWalletsDto extends PaginationDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  lowBalance?: boolean;
}

export class ListWalletTransactionsDto extends PaginationDto {
  @IsOptional()
  @IsIn(['recharge', 'gift', 'adjustment', 'usage', 'refund'])
  type?: string;
}

export class AdjustWalletDto {
  @Type(() => Number)
  @IsInt()
  @NotEquals(0)
  @Min(-MAX_WALLET_POINTS)
  @Max(MAX_WALLET_POINTS)
  points: number;

  @IsString()
  @MinLength(3)
  @MaxLength(500)
  note: string;

  @IsString()
  @MinLength(8)
  @MaxLength(128)
  idempotencyKey: string;
}

export class ListRechargePackagesDto extends PaginationDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @IsIn(['active', 'inactive', 'disabled', 'archived'])
  status?: string;

  @IsOptional()
  @Transform(({ value }) => {
    if (value === true || value === 'true') return true;
    if (value === false || value === 'false') return false;
    return value;
  })
  @IsBoolean()
  enabled?: boolean;
}

export class CreateRechargePackageDto {
  @IsString()
  appId: string;

  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name: string;

  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount: number;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_WALLET_POINTS)
  basePoints: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_RECHARGE_GIFT_RATE)
  giftRate?: number;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsIn(['active', 'inactive', 'disabled', 'archived'])
  status?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(-100_000)
  @Max(100_000)
  sortOrder?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class UpdateRechargePackageDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0.01)
  amount?: number;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_WALLET_POINTS)
  basePoints?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 2 })
  @Min(0)
  @Max(MAX_RECHARGE_GIFT_RATE)
  giftRate?: number;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsIn(['active', 'inactive', 'disabled', 'archived'])
  status?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(-100_000)
  @Max(100_000)
  sortOrder?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  note?: string;
}

export class ListPricingFeaturesDto extends PaginationDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  planId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class UpdatePricingFeatureDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(2_000_000_000)
  unitPricePoints?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(2_000_000_000)
  advancedAddonPoints?: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  pricingNote?: string;
}

export class PricingFeatureBatchItemDto {
  @IsString()
  @MinLength(1)
  id: string;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(2_000_000_000)
  unitPricePoints: number;

  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(2_000_000_000)
  advancedAddonPoints: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  pricingNote?: string;
}

export class UpdatePricingFeaturesBatchDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => PricingFeatureBatchItemDto)
  items: PricingFeatureBatchItemDto[];
}
