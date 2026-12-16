import {
  IsBoolean,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import { PaginationDto } from '../../../common/dto/pagination.dto';

const CREDENTIAL_REF_PATTERN =
  /^(?:MINIO|S3|AWS|STORAGE)_[A-Z0-9_]{1,56}$/;

export class UpsertObjectStorageConfigurationDto {
  @IsOptional()
  @IsIn(['s3', 'minio'])
  provider?: 's3' | 'minio';

  @IsString()
  @IsNotEmpty()
  @MaxLength(80)
  displayName!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  @Matches(/^(?!.*(?:^|\/)(?:\.{0,2})(?:\/|$))[A-Za-z0-9.-]+(?::\d{1,5})?$/)
  endpoint!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(64)
  @Matches(/^[A-Za-z0-9-]+$/)
  region!: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(63)
  @Matches(/^[a-z0-9](?:[a-z0-9.-]{1,61}[a-z0-9])?$/)
  bucket!: string;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  prefix?: string;

  @IsBoolean()
  useSsl!: boolean;

  @IsBoolean()
  pathStyle!: boolean;

  @IsString()
  @IsNotEmpty()
  @Matches(CREDENTIAL_REF_PATTERN)
  accessKeyRef!: string;

  @IsString()
  @IsNotEmpty()
  @Matches(CREDENTIAL_REF_PATTERN)
  secretKeyRef!: string;

  @IsBoolean()
  allowPrivateNetwork!: boolean;

  @IsBoolean()
  enabled!: boolean;
}

export class UpdateObjectStorageConfigurationDto {
  @IsOptional()
  @IsIn(['s3', 'minio'])
  provider?: 's3' | 'minio';

  @IsOptional()
  @IsString()
  @MaxLength(80)
  displayName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(255)
  @Matches(/^(?!.*(?:^|\/)(?:\.{0,2})(?:\/|$))[A-Za-z0-9.-]+(?::\d{1,5})?$/)
  endpoint?: string;

  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Matches(/^[A-Za-z0-9-]+$/)
  region?: string;

  @IsOptional()
  @IsString()
  @MaxLength(63)
  @Matches(/^[a-z0-9](?:[a-z0-9.-]{1,61}[a-z0-9])?$/)
  bucket?: string;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  prefix?: string;

  @IsOptional()
  @IsBoolean()
  useSsl?: boolean;

  @IsOptional()
  @IsBoolean()
  pathStyle?: boolean;

  @IsOptional()
  @IsString()
  @Matches(CREDENTIAL_REF_PATTERN)
  accessKeyRef?: string;

  @IsOptional()
  @IsString()
  @Matches(CREDENTIAL_REF_PATTERN)
  secretKeyRef?: string;

  @IsOptional()
  @IsBoolean()
  allowPrivateNetwork?: boolean;

  @IsOptional()
  @IsBoolean()
  enabled?: boolean;
}

export class ListObjectStorageHistoryDto extends PaginationDto {
  @IsOptional()
  @IsIn(['media', 'backup'])
  purpose?: 'media' | 'backup';
}

export class ObjectStoragePurposeParamDto {
  @IsIn(['media', 'backup'])
  purpose!: 'media' | 'backup';
}

export class ObjectStorageCheckTimeoutDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1000)
  @Max(15000)
  timeoutMs?: number;
}
