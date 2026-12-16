import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateNested,
} from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';

export class ListTenantVerificationsDto extends PaginationDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @IsIn(['pending', 'approved', 'rejected', 'withdrawn'])
  status?: string;

  @IsOptional()
  @IsIn(['company', 'individual', 'other'])
  verificationType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  search?: string;
}

export class VerificationMaterialDto {
  @IsOptional()
  @IsString()
  @MaxLength(80)
  id?: string;

  @IsString()
  @MinLength(1)
  @MaxLength(120)
  name!: string;

  @IsString()
  @MinLength(1)
  @MaxLength(512)
  objectKey!: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  contentType?: string;

  @IsOptional()
  @IsString()
  @MaxLength(120)
  bucket?: string;

  @IsOptional()
  @IsString()
  @MaxLength(128)
  hash?: string;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(100 * 1024 * 1024)
  sizeBytes?: number;
}

export class UploadVerificationMaterialDto {
  @IsOptional()
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  tenantId?: string;
}

export class SubmitTenantVerificationDto {
  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @IsIn(['company', 'individual', 'other'])
  verificationType?: string;

  @IsString()
  @MinLength(2)
  @MaxLength(160)
  legalName!: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  registrationNo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  contactName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  contactPhone?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(160)
  contactEmail?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => VerificationMaterialDto)
  materials?: VerificationMaterialDto[];
}

export class UpdateTenantVerificationDto {
  @IsOptional()
  @IsIn(['company', 'individual', 'other'])
  verificationType?: string;

  @IsOptional()
  @IsString()
  @MinLength(2)
  @MaxLength(160)
  legalName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  registrationNo?: string;

  @IsOptional()
  @IsString()
  @MaxLength(80)
  contactName?: string;

  @IsOptional()
  @IsString()
  @MaxLength(40)
  contactPhone?: string;

  @IsOptional()
  @IsEmail()
  @MaxLength(160)
  contactEmail?: string;

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ValidateNested({ each: true })
  @Type(() => VerificationMaterialDto)
  materials?: VerificationMaterialDto[];
}

export class ApproveTenantVerificationDto {
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class RejectTenantVerificationDto {
  @IsString()
  @MinLength(2)
  @MaxLength(1000)
  note!: string;
}
