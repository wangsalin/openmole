import { IsEmail, IsIn, IsOptional, IsString } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';

export class ListPlatformMembersDto extends PaginationDto {
  @IsOptional()
  @IsIn(['active', 'inactive', 'disabled', 'archived'])
  status?: string;
}

export class AddPlatformMemberDto {
  @IsEmail()
  email: string;

  @IsString()
  roleId: string;
}

export class UpdatePlatformMemberDto {
  @IsOptional()
  @IsString()
  roleId?: string;

  @IsOptional()
  @IsIn(['active', 'inactive', 'disabled', 'archived'])
  status?: string;
}
