import {
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';

export class MfaChallengeTokenDto {
  @IsString()
  @MinLength(32)
  @MaxLength(256)
  challengeToken: string;
}

export class VerifyMfaDto extends MfaChallengeTokenDto {
  @IsString()
  @MinLength(6)
  @MaxLength(64)
  code: string;

  @IsOptional()
  @IsIn(['totp', 'recovery_code'])
  method?: 'totp' | 'recovery_code';
}

export class ConfirmMfaEnrollmentDto extends MfaChallengeTokenDto {
  @IsString()
  @Matches(/^\d{6}$/)
  code: string;
}

export class StartMfaEnrollmentDto {
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  currentPassword: string;
}

export class ConfirmAuthenticatedMfaEnrollmentDto {
  @IsString()
  @Matches(/^\d{6}$/)
  code: string;
}

export class VerifySensitiveMfaActionDto {
  @IsString()
  @MinLength(8)
  @MaxLength(72)
  currentPassword: string;

  @IsString()
  @MinLength(6)
  @MaxLength(64)
  code: string;

  @IsOptional()
  @IsIn(['totp', 'recovery_code'])
  method?: 'totp' | 'recovery_code';
}
