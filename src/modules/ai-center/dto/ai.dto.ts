import {
  ArrayMaxSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUrl,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Transform, Type } from 'class-transformer';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import {
  PROMPT_CATEGORY_MAX_LENGTH,
  PROMPT_SCENARIO_KEYS_MAX_COUNT,
  PROMPT_SCENARIO_KEY_MAX_LENGTH,
  PROMPT_TAG_MAX_LENGTH,
  PROMPT_TAGS_MAX_COUNT,
} from '../prompt-metadata';

const commonStatuses = ['active', 'inactive', 'disabled', 'archived'];

export class ListAiProvidersDto extends PaginationDto {
  @IsOptional()
  @IsIn(commonStatuses)
  status?: string;
}

export class CreateAiProviderDto {
  @IsString()
  providerKey: string;

  @IsString()
  name: string;

  @IsOptional()
  @IsUrl({ require_tld: false })
  baseUrl?: string;

  @IsOptional()
  @IsString()
  @Matches(
    /^(?:env:)?(?:AI_PROVIDER_[A-Z0-9_]+|OPENAI_API_KEY|DEEPSEEK_API_KEY|MINIMAX_API_KEY|ANTHROPIC_API_KEY|GOOGLE_API_KEY|GEMINI_API_KEY|MOONSHOT_API_KEY|DASHSCOPE_API_KEY|ZHIPU_API_KEY)$/,
  )
  secretRef?: string;

  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @IsOptional()
  @IsIn(commonStatuses)
  status?: string;
}

export class UpdateAiProviderDto {
  @IsOptional()
  @IsString()
  providerKey?: string;

  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsUrl({ require_tld: false })
  baseUrl?: string;

  @IsOptional()
  @IsString()
  @Matches(
    /^(?:env:)?(?:AI_PROVIDER_[A-Z0-9_]+|OPENAI_API_KEY|DEEPSEEK_API_KEY|MINIMAX_API_KEY|ANTHROPIC_API_KEY|GOOGLE_API_KEY|GEMINI_API_KEY|MOONSHOT_API_KEY|DASHSCOPE_API_KEY|ZHIPU_API_KEY)$/,
  )
  secretRef?: string;

  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @IsOptional()
  @IsIn(commonStatuses)
  status?: string;
}

export class ListAiModelsDto extends PaginationDto {
  @IsOptional()
  @IsString()
  providerId?: string;

  @IsOptional()
  @IsIn(commonStatuses)
  status?: string;

  @IsOptional()
  @IsString()
  modality?: string;
}

export class CreateAiModelDto {
  @IsString()
  providerId: string;

  @IsString()
  modelKey: string;

  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  modality?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  inputTokenPrice?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  outputTokenPrice?: number;

  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @IsOptional()
  @IsIn(commonStatuses)
  status?: string;
}

export class UpdateAiModelDto {
  @IsOptional()
  @IsString()
  providerId?: string;

  @IsOptional()
  @IsString()
  modelKey?: string;

  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  modality?: string;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  inputTokenPrice?: number;

  @IsOptional()
  @Type(() => Number)
  @IsNumber()
  @Min(0)
  outputTokenPrice?: number;

  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @IsOptional()
  @IsIn(commonStatuses)
  status?: string;
}

export class ListAiRoutesDto extends PaginationDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @IsString()
  routeKey?: string;

  @IsOptional()
  @IsIn(commonStatuses)
  status?: string;
}

export class CreateAiRouteDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsString()
  routeKey: string;

  @IsString()
  primaryModelId: string;

  @IsOptional()
  @IsString()
  fallbackModelId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @ArrayUnique()
  @IsString({ each: true })
  fallbackModelIds?: string[];

  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @IsOptional()
  @IsIn(commonStatuses)
  status?: string;
}

export class UpdateAiRouteDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @IsString()
  routeKey?: string;

  @IsOptional()
  @IsString()
  primaryModelId?: string;

  @IsOptional()
  @IsString()
  fallbackModelId?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(8)
  @ArrayUnique()
  @IsString({ each: true })
  fallbackModelIds?: string[];

  @IsOptional()
  @IsObject()
  config?: Record<string, unknown>;

  @IsOptional()
  @IsIn(commonStatuses)
  status?: string;
}

export class ListAiCallLogsDto extends PaginationDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  providerKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  modelKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  routeKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  promptKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  sourceType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  sourceId?: string;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  paginated?: boolean;
}

export class ListPromptsDto extends PaginationDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @IsIn(commonStatuses)
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;

  @IsOptional()
  @IsString()
  @MaxLength(PROMPT_CATEGORY_MAX_LENGTH)
  category?: string;

  @IsOptional()
  @IsString()
  @MaxLength(PROMPT_TAG_MAX_LENGTH)
  tag?: string;

  @IsOptional()
  @IsString()
  @MaxLength(PROMPT_SCENARIO_KEY_MAX_LENGTH)
  scenarioKey?: string;

  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  paginated?: boolean;
}

export class CreatePromptDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsString()
  promptKey: string;

  @IsString()
  name: string;

  @IsOptional()
  @IsString()
  description?: string;

  @IsOptional()
  @IsString()
  @MaxLength(PROMPT_CATEGORY_MAX_LENGTH)
  category?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PROMPT_TAGS_MAX_COUNT)
  @IsString({ each: true })
  @MaxLength(PROMPT_TAG_MAX_LENGTH, { each: true })
  tags?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PROMPT_SCENARIO_KEYS_MAX_COUNT)
  @IsString({ each: true })
  @MaxLength(PROMPT_SCENARIO_KEY_MAX_LENGTH, { each: true })
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, { each: true })
  applicableScenarioKeys?: string[];

  @IsOptional()
  @IsObject()
  contextPolicy?: Record<string, unknown>;
}

export class UpdatePromptMetadataDto {
  @IsOptional()
  @IsString()
  @MaxLength(PROMPT_CATEGORY_MAX_LENGTH)
  category?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PROMPT_TAGS_MAX_COUNT)
  @IsString({ each: true })
  @MaxLength(PROMPT_TAG_MAX_LENGTH, { each: true })
  tags?: string[];

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(PROMPT_SCENARIO_KEYS_MAX_COUNT)
  @IsString({ each: true })
  @MaxLength(PROMPT_SCENARIO_KEY_MAX_LENGTH, { each: true })
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._-]*$/, { each: true })
  applicableScenarioKeys?: string[];

  @IsOptional()
  @IsObject()
  contextPolicy?: Record<string, unknown>;
}

export class CreatePromptVersionDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version?: number;

  @IsString()
  content: string;

  @IsOptional()
  @IsObject()
  variables?: Record<string, unknown>;

  @IsOptional()
  @IsIn(['draft', 'published', 'archived'])
  status?: string;
}

export class PublishPromptDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version: number;
}

export class AiMonitorSummaryDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @IsString()
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  providerKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  modelKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  routeKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  promptKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  sourceType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(160)
  sourceId?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  days?: number;

  @IsOptional()
  @IsDateString()
  from?: string;

  @IsOptional()
  @IsDateString()
  to?: string;
}

export class TestAiProviderDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(500)
  @Max(15000)
  timeoutMs?: number;
}

export class TestRunPromptDto {
  @IsString()
  content: string;

  @IsOptional()
  @IsObject()
  variables?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  routeKey?: string;

  @IsOptional()
  @IsBoolean()
  dryRun?: boolean;

  @IsOptional()
  @IsString()
  promptVersionId?: string;

  @IsOptional()
  @IsString()
  input?: string;
}
