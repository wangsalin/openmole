import {
  Body,
  Controller,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  Req,
} from '@nestjs/common';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import { AuthenticatedRequest } from '../../common/types/authenticated-request';
import { SelfRegistrationDto } from './dto/self-registration.dto';
import { SelfRegistrationService } from './self-registration.service';

@Controller('auth')
export class SelfRegistrationController {
  constructor(private readonly registration: SelfRegistrationService) {}

  @RateLimit({
    name: 'auth.register',
    limit: 5,
    windowSec: 600,
    keyBy: 'ip',
  })
  @Post('register')
  @HttpCode(HttpStatus.ACCEPTED)
  @Header('cache-control', 'no-store')
  @Header('pragma', 'no-cache')
  register(
    @Body() body: SelfRegistrationDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.registration.register(body, request);
  }
}
