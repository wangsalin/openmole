import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  MinLength,
} from 'class-validator';
import { Type } from 'class-transformer';
import { MAX_WALLET_POINTS } from '../../../common/wallet-points-policy';

const idempotencyPattern = /^[A-Za-z0-9._:-]{8,128}$/;
const reviewStatuses = ['open', 'investigating', 'resolved', 'ignored'];

export class AiCallOperationDto {
  @IsString()
  @Matches(idempotencyPattern)
  idempotencyKey: string;
}

export class RetryAiCallDto extends AiCallOperationDto {
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class RefundAiCallDto extends AiCallOperationDto {
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(MAX_WALLET_POINTS)
  points: number;

  @IsString()
  @MinLength(2)
  @MaxLength(1000)
  note: string;
}

export class WriteOffAiCallDto extends AiCallOperationDto {
  @IsString()
  @MinLength(2)
  @MaxLength(1000)
  note: string;
}

export class ReviewAiCallDto extends AiCallOperationDto {
  @IsIn(reviewStatuses)
  status: 'open' | 'investigating' | 'resolved' | 'ignored';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  note?: string;
}

export class NoteAiCallDto extends AiCallOperationDto {
  @IsString()
  @MinLength(2)
  @MaxLength(1000)
  note: string;
}
