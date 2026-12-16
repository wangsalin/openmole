import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';

export class ListBackupRunsDto extends PaginationDto {
  @IsOptional()
  @IsIn(['queued', 'running', 'succeeded', 'failed'])
  status?: string;

  @IsOptional()
  @IsIn(['manual', 'schedule'])
  trigger?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class UpdateBackupPolicyDto {
  @IsOptional()
  @IsBoolean()
  enabled?: boolean;

  @IsOptional()
  @IsIn(['local', 'object-storage'])
  targetMode?: 'local' | 'object-storage';

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(168)
  intervalHours?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(90)
  retentionCount?: number;

  @IsOptional()
  @IsBoolean()
  includeDatabase?: boolean;

  @IsOptional()
  @IsBoolean()
  includeObjects?: boolean;

  @IsOptional()
  @IsString()
  @MaxLength(256)
  @Matches(/^[A-Za-z0-9._/-]*$/)
  objectPrefix?: string;
}

export class TriggerBackupDto {
  @IsOptional()
  @IsBoolean()
  includeDatabase?: boolean;

  @IsOptional()
  @IsBoolean()
  includeObjects?: boolean;
}

export class ListBackupDrillsDto extends PaginationDto {
  @IsOptional()
  @IsString()
  backupRunId?: string;

  @IsOptional()
  @IsIn(['passed', 'failed'])
  status?: string;
}

export class BackupDrillStageDto {
  @IsIn([
    'temporary_write',
    'read_back',
    'checksum',
    'target_database',
    'restore_data',
  ])
  key!: string;

  @IsIn(['passed', 'failed', 'skipped'])
  status!: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  message?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(86_400_000)
  durationMs?: number;
}

export class RecordBackupDrillDto {
  @IsIn(['passed', 'failed'])
  status!: string;

  @IsString()
  @MaxLength(120)
  target!: string;

  @Matches(/^[a-f0-9]{64}$/i)
  reportSha256!: string;

  @IsDateString()
  startedAt!: string;

  @IsDateString()
  finishedAt!: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(5)
  @ValidateNested({ each: true })
  @Type(() => BackupDrillStageDto)
  stages!: BackupDrillStageDto[];

  @IsOptional()
  @IsString()
  @MaxLength(2000)
  notes?: string;
}
