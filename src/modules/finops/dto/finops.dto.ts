import { Transform, Type } from 'class-transformer';
import {
  IsDate,
  IsIn,
  IsNumber,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';

export const AI_COST_MODALITIES = [
  'text',
  'image',
  'video',
  'audio',
  'embedding',
  'multimodal',
] as const;

export const AI_COST_RULE_STATUSES = [
  'draft',
  'active',
  'retired',
  'rejected',
] as const;

export class ProviderCostQueryDto extends PaginationDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  providerKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  modelKey?: string;

  @IsOptional()
  @IsIn(AI_COST_MODALITIES)
  modality?: string;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  from?: Date;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  to?: Date;
}

export class ListAiCostRulesDto extends PaginationDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  providerKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  modelKey?: string;

  @IsOptional()
  @IsIn(AI_COST_MODALITIES)
  modality?: string;

  @IsOptional()
  @IsIn(AI_COST_RULE_STATUSES)
  status?: string;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  effectiveAt?: Date;
}

export class CreateAiCostRuleDto {
  @IsString()
  @MaxLength(120)
  providerKey!: string;

  @IsString()
  @MaxLength(160)
  modelKey!: string;

  @IsIn(AI_COST_MODALITIES)
  modality!: string;

  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency!: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 8 })
  @Min(0)
  @Max(1_000_000)
  inputTokenPricePerMillion?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 8 })
  @Min(0)
  @Max(1_000_000)
  outputTokenPricePerMillion?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 8 })
  @Min(0)
  @Max(1_000_000)
  unitPrice?: number;

  @Type(() => Date)
  @IsDate()
  effectiveFrom!: Date;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  effectiveTo?: Date;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class UpdateAiCostRuleDto {
  @IsOptional()
  @IsIn(AI_COST_MODALITIES)
  modality?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Z]{3}$/)
  currency?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 8 })
  @Min(0)
  @Max(1_000_000)
  inputTokenPricePerMillion?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 8 })
  @Min(0)
  @Max(1_000_000)
  outputTokenPricePerMillion?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber({ maxDecimalPlaces: 8 })
  @Min(0)
  @Max(1_000_000)
  unitPrice?: number;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  effectiveFrom?: Date;

  @IsOptional()
  @Type(() => Date)
  @IsDate()
  effectiveTo?: Date;

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class ReviewAiCostRuleDto {
  @IsIn(['approve', 'reject'])
  decision!: 'approve' | 'reject';

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}

export class DisableAiCostRuleDto {
  @IsOptional()
  @IsString()
  @MaxLength(2000)
  reason?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  effectiveNow?: boolean;
}
