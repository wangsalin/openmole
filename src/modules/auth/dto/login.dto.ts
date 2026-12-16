import {
  IsEmail,
  IsString,
  Matches,
  MinLength,
  ValidateIf,
} from 'class-validator';

const LOGIN_IDENTIFIER_PATTERN =
  /^(?:[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}|\+?[0-9][0-9\s().-]{5,19})$/i;

export class LoginDto {
  @ValidateIf((dto: LoginDto) => dto.email !== undefined || dto.identifier === undefined)
  @IsEmail()
  email?: string;

  @ValidateIf(
    (dto: LoginDto) =>
      dto.identifier !== undefined || dto.email === undefined,
  )
  @IsString()
  @Matches(LOGIN_IDENTIFIER_PATTERN, {
    message: 'identifier must be a valid email address or phone number',
  })
  identifier?: string;

  @IsString()
  @MinLength(8)
  password: string;
}
