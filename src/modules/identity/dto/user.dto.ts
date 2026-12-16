import { PartialType } from '@nestjs/swagger';
import {
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';

export class ListUsersDto extends PaginationDto {
  @IsOptional()
  @IsString()
  q?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsOptional()
  @IsIn(['active', 'inactive', 'disabled', 'archived'])
  status?: string;

  @IsOptional()
  @IsIn(['active', 'deleted', 'all'])
  deleted?: 'active' | 'deleted' | 'all';

  @IsOptional()
  @IsString()
  @MaxLength(64)
  declare sortBy?: string;

  @IsOptional()
  @IsIn(['asc', 'desc'])
  declare sortOrder?: 'asc' | 'desc';

  @IsOptional()
  @IsIn(['true', 'false'])
  emailVerified?: 'true' | 'false';
}

export class CreateUserDto {
  @IsOptional()
  @IsString()
  phone?: string;

  @IsOptional()
  @IsEmail()
  email?: string;

  @IsString()
  @MinLength(8)
  password: string;

  @IsOptional()
  @IsString()
  displayName?: string;

  @IsOptional()
  @IsString()
  avatarUrl?: string;

  @IsOptional()
  @IsIn(['active', 'inactive', 'disabled', 'archived'])
  status?: string;
}

export class UpdateUserDto extends PartialType(CreateUserDto) {}

export class DeleteUserDto {
  @IsString()
  @MinLength(3)
  @MaxLength(500)
  reason: string;
}
