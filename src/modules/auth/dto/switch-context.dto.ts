import { IsOptional, IsString, Matches } from 'class-validator';

export class SwitchContextDto {
  @IsString()
  @Matches(/\S/)
  appId: string;

  @IsOptional()
  @IsString()
  @Matches(/\S/)
  tenantId?: string;
}
