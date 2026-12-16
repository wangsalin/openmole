import { Type } from 'class-transformer';
import {
  IsArray,
  IsBoolean,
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
  ValidateNested,
} from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';
import { WORKFLOW_NODE_TYPES } from '../workflow-graph';

export class WorkflowPositionDto {
  @Type(() => Number)
  @IsNumber()
  @Min(-1_000_000)
  @Max(1_000_000)
  x!: number;

  @Type(() => Number)
  @IsNumber()
  @Min(-1_000_000)
  @Max(1_000_000)
  y!: number;
}

export class WorkflowNodeDto {
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/)
  id!: string;

  @IsIn(WORKFLOW_NODE_TYPES)
  type!: string;

  @IsString()
  @MaxLength(120)
  title!: string;

  @ValidateNested()
  @Type(() => WorkflowPositionDto)
  position!: WorkflowPositionDto;

  @IsObject()
  config!: Record<string, unknown>;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class WorkflowEdgeDto {
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/)
  id!: string;

  @IsString()
  source!: string;

  @IsString()
  target!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  label?: string;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  condition?: string;
}

export class WorkflowGraphDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WorkflowNodeDto)
  nodes!: WorkflowNodeDto[];

  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => WorkflowEdgeDto)
  edges!: WorkflowEdgeDto[];
}

export class ListWorkflowsDto extends PaginationDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @IsIn(['draft', 'active', 'disabled', 'archived'])
  status?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class CreateWorkflowDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/)
  templateKey?: string;

  @IsOptional()
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/)
  workflowKey?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => WorkflowGraphDto)
  graph?: WorkflowGraphDto;
}

export class UpdateWorkflowDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  description?: string;

  @IsOptional()
  @IsIn(['draft', 'active', 'disabled', 'archived'])
  status?: string;
}

export class SaveWorkflowDraftDto {
  @ValidateNested()
  @Type(() => WorkflowGraphDto)
  graph!: WorkflowGraphDto;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  changeSummary?: string;
}

export class ValidateWorkflowDto {
  @IsOptional()
  @ValidateNested()
  @Type(() => WorkflowGraphDto)
  graph?: WorkflowGraphDto;
}

export class PublishWorkflowDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  changeSummary?: string;
}

export class CloneWorkflowDto {
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/)
  workflowKey!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;
}

export class RestoreWorkflowVersionDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version!: number;

  @IsOptional()
  @IsString()
  @MaxLength(500)
  changeSummary?: string;
}

export class WorkflowDiffDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  from!: number;

  @Type(() => Number)
  @IsInt()
  @Min(1)
  to!: number;
}

export class TestRunWorkflowDto {
  @IsOptional()
  @IsIn(['dry-run', 'live'])
  mode?: 'dry-run' | 'live';

  @IsOptional()
  @IsObject()
  input?: Record<string, unknown>;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  version?: number;

  @IsOptional()
  @ValidateNested()
  @Type(() => WorkflowGraphDto)
  graph?: WorkflowGraphDto;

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

export class SubmitWorkflowRunDto extends TestRunWorkflowDto {}

export class TestWorkflowNodeDto {
  @IsString()
  @Matches(/^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/)
  nodeKey!: string;

  @IsOptional()
  @ValidateNested()
  @Type(() => WorkflowGraphDto)
  graph?: WorkflowGraphDto;

  @IsOptional()
  @IsObject()
  input?: Record<string, unknown>;

  @IsOptional()
  @IsObject()
  mockContext?: Record<string, unknown>;

  @IsOptional()
  @IsIn(['dry-run', 'live'])
  mode?: 'dry-run' | 'live';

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

export class ListWorkflowRunsDto extends PaginationDto {
  @IsOptional()
  @IsIn([
    'queued',
    'running',
    'succeeded',
    'failed',
    'cancelled',
    'timed_out',
    'blocked',
    'rejected',
  ])
  status?: string;

  @IsOptional()
  @IsIn(['live', 'dry-run'])
  mode?: 'live' | 'dry-run';
}
