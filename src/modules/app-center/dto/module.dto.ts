import { IsBoolean, IsOptional, IsString } from 'class-validator';

export class ListModulesQueryDto {
  @IsOptional()
  @IsString()
  appId?: string;

  @IsOptional()
  @IsString()
  tenantId?: string;
}

export class AppModulesQueryDto {
  @IsOptional()
  @IsString()
  tenantId?: string;
}

export class ToggleModuleDto {
  @IsBoolean()
  enabled: boolean;
}
