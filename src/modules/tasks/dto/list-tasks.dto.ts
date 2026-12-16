import { IsIn, IsOptional, IsString } from 'class-validator';
import { PaginationDto } from '../../../common/dto/pagination.dto';

export class ListTasksDto extends PaginationDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;

  @IsOptional()
  @IsString()
  taskType?: string;

  @IsOptional()
  @IsIn(['pending', 'running', 'succeeded', 'failed', 'cancelled'])
  status?: string;
}
