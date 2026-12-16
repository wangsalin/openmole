import {
  Body,
  Controller,
  Delete,
  Get,
  Header,
  Post,
  Req,
  Res,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import {
  AuthenticatedRequest,
  RequestUser,
} from '../../common/types/authenticated-request';
import { AuthService } from './auth.service';
import {
  ConfirmAuthenticatedMfaEnrollmentDto,
  ConfirmMfaEnrollmentDto,
  MfaChallengeTokenDto,
  StartMfaEnrollmentDto,
  VerifyMfaDto,
  VerifySensitiveMfaActionDto,
} from './dto/mfa.dto';
import { JwtAuthGuard } from './jwt-auth.guard';
import { MfaService } from './mfa.service';
import { SessionCookieService } from './session-cookie.service';

@Controller('auth/mfa')
export class MfaController {
  constructor(
    private readonly auth: AuthService,
    private readonly mfa: MfaService,
    private readonly sessionCookies: SessionCookieService,
  ) {}

  @RateLimit({
    name: 'auth.mfa.verify',
    limit: 10,
    windowSec: 60,
    keyBy: 'ip',
  })
  @Post('verify')
  @Header('cache-control', 'no-store')
  @Header('pragma', 'no-cache')
  async verify(
    @Body() body: VerifyMfaDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const session = await this.auth.completeMfaLogin(
      body.challengeToken,
      body.code,
      body.method,
      request,
    );
    this.sessionCookies.apply(response, request, session);
    return session;
  }

  @RateLimit({
    name: 'auth.mfa.enrollment.start',
    limit: 10,
    windowSec: 60,
    keyBy: 'ip',
  })
  @Post('enrollment/challenge')
  startRequiredEnrollment(
    @Body() body: MfaChallengeTokenDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.mfa.startRequiredEnrollment(body.challengeToken, request);
  }

  @RateLimit({
    name: 'auth.mfa.enrollment.confirm',
    limit: 10,
    windowSec: 60,
    keyBy: 'ip',
  })
  @Post('enrollment/confirm')
  @Header('cache-control', 'no-store')
  @Header('pragma', 'no-cache')
  async confirmRequiredEnrollment(
    @Body() body: ConfirmMfaEnrollmentDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const session = await this.auth.completeRequiredMfaEnrollment(
      body.challengeToken,
      body.code,
      request,
    );
    this.sessionCookies.apply(response, request, session);
    return session;
  }

  @Get()
  @UseGuards(JwtAuthGuard)
  status(@CurrentUser() user: RequestUser) {
    return this.mfa.status(user.sub);
  }

  @Post('setup')
  @RateLimit({
    name: 'auth.mfa.setup',
    limit: 10,
    windowSec: 60,
    keyBy: 'authorization-or-ip',
  })
  @UseGuards(JwtAuthGuard)
  startAuthenticatedEnrollment(
    @CurrentUser() user: RequestUser,
    @Body() body: StartMfaEnrollmentDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.mfa.startAuthenticatedEnrollment(
      user.sub,
      body.currentPassword,
      request,
    );
  }

  @Post('setup/confirm')
  @RateLimit({
    name: 'auth.mfa.setup.confirm',
    limit: 10,
    windowSec: 60,
    keyBy: 'authorization-or-ip',
  })
  @UseGuards(JwtAuthGuard)
  confirmAuthenticatedEnrollment(
    @CurrentUser() user: RequestUser,
    @Body() body: ConfirmAuthenticatedMfaEnrollmentDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.mfa.confirmAuthenticatedEnrollment(
      user.sub,
      body.code,
      request,
    );
  }

  @Post('recovery-codes')
  @RateLimit({
    name: 'auth.mfa.recovery_codes',
    limit: 5,
    windowSec: 60,
    keyBy: 'authorization-or-ip',
  })
  @UseGuards(JwtAuthGuard)
  regenerateRecoveryCodes(
    @CurrentUser() user: RequestUser,
    @Body() body: VerifySensitiveMfaActionDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.mfa.regenerateRecoveryCodes(
      user.sub,
      body.currentPassword,
      body.code,
      body.method ?? 'totp',
      request,
    );
  }

  @Delete()
  @RateLimit({
    name: 'auth.mfa.disable',
    limit: 5,
    windowSec: 60,
    keyBy: 'authorization-or-ip',
  })
  @UseGuards(JwtAuthGuard)
  disable(
    @CurrentUser() user: RequestUser,
    @Body() body: VerifySensitiveMfaActionDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.mfa.disable(
      user.sub,
      body.currentPassword,
      body.code,
      body.method ?? 'totp',
      request,
    );
  }
}
