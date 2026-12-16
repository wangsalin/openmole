import {
  IsIn,
  IsOptional,
  IsString,
  MaxLength,
  MinLength,
} from 'class-validator';

export class CreateRechargeOrderDto {
  @IsString()
  @MinLength(1)
  @MaxLength(128)
  rechargePackageId: string;
}

export class StartRechargeCheckoutDto {
  @IsOptional()
  @IsIn(['mock'])
  provider?: 'mock';
}

export class CancelRechargeOrderDto {
  @IsOptional()
  @IsString()
  @MaxLength(500)
  reason?: string;
}
