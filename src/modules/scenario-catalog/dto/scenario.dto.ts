import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';

export const scenarioStatuses = [
  'draft',
  'published',
  'offline',
  'archived',
] as const;
export const scenarioDriverModes = ['workflow', 'prompt', 'native'] as const;
export const scenarioOutputTypes = [
  'text',
  'json',
  'image',
  'video',
  'audio',
] as const;

export class ListScenariosDto extends PaginationDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @IsIn(scenarioStatuses)
  status?: string;

  @IsOptional()
  @IsIn(scenarioDriverModes)
  driverMode?: string;

  @IsOptional()
  @IsIn(scenarioOutputTypes)
  outputType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  groupKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class ScenarioSubFeatureDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  key!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  description?: string;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  targetKey?: string;
}

export class CreateScenarioDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsString()
  @MinLength(2)
  @MaxLength(120)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)
  scenarioKey!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  icon?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  groupKey?: string;

  @IsIn(scenarioDriverModes)
  driverMode!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  targetKey?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  targetVersion?: number;

  @IsOptional()
  @IsIn(scenarioOutputTypes)
  outputType?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(-100000)
  @Max(100000)
  sortOrder?: number;

  @IsOptional()
  @IsObject()
  guards?: Record<string, unknown>;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ScenarioSubFeatureDto)
  subFeatures?: ScenarioSubFeatureDto[];
}

export class UpdateScenarioDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  icon?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  groupKey?: string;

  @IsOptional()
  @IsIn(scenarioDriverModes)
  driverMode?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  targetKey?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  targetVersion?: number;

  @IsOptional()
  @IsIn(scenarioOutputTypes)
  outputType?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(-100000)
  @Max(100000)
  sortOrder?: number;

  @IsOptional()
  @IsObject()
  guards?: Record<string, unknown>;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(20)
  @ValidateNested({ each: true })
  @Type(() => ScenarioSubFeatureDto)
  subFeatures?: ScenarioSubFeatureDto[];
}

export class DuplicateScenarioDto {
  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(120)
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._-]*$/)
  scenarioKey?: string;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name?: string;
}

export class TestRunScenarioDto {
  @IsOptional()
  @IsObject()
  input?: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  variables?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  routeKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(20_000)
  text?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version?: number;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  featureKey?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(3)
  maxAttempts?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1000)
  @Max(60_000)
  timeoutMs?: number;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9._:-]{8,128}$/)
  idempotencyKey?: string;
}
