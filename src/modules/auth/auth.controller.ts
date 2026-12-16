import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  Res,
  UnauthorizedException,
  UseGuards,
} from '@nestjs/common';
import { Response } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CurrentTenantContext } from '../../common/decorators/tenant-context.decorator';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import {
  AuthenticatedRequest,
  RequestUser,
  TenantContext,
} from '../../common/types/authenticated-request';
import { LoginDto } from './dto/login.dto';
import { ChangePasswordDto } from './dto/change-password.dto';
import { SwitchContextDto } from './dto/switch-context.dto';
import { RefreshTokenDto } from './dto/refresh-token.dto';
import {
  ForgotPasswordDto,
  ResetPasswordDto,
  VerifyEmailDto,
} from './dto/account-lifecycle.dto';
import { JwtAuthGuard } from './jwt-auth.guard';
import { AccountLifecycleService } from './account-lifecycle.service';
import { AuthPolicyService } from './auth-policy.service';
import { AuthService } from './auth.service';
import { SessionCookieService } from './session-cookie.service';

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly authPolicy: AuthPolicyService,
    private readonly accountLifecycle: AccountLifecycleService,
    private readonly sessionCookies: SessionCookieService,
  ) {}

  @RateLimit({
    name: 'auth.config',
    limit: 60,
    windowSec: 60,
    keyBy: 'ip',
  })
  @Get('config')
  config() {
    return this.authPolicy.getPublicLoginConfiguration();
  }

  @RateLimit({
    name: 'auth.login',
    limit: 10,
    windowSec: 60,
    keyBy: 'ip',
  })
  @Post('login')
  @Header('cache-control', 'no-store')
  @Header('pragma', 'no-cache')
  async login(
    @Body() dto: LoginDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const session = await this.authService.login(dto, request);
    this.sessionCookies.apply(response, request, session);
    return session;
  }

  @RateLimit({
    name: 'auth.refresh',
    limit: 30,
    windowSec: 60,
    keyBy: 'ip',
  })
  @Post('refresh')
  @HttpCode(HttpStatus.OK)
  @Header('cache-control', 'no-store')
  @Header('pragma', 'no-cache')
  async refresh(
    @Body() dto: RefreshTokenDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const refreshToken =
      dto?.refreshToken ?? this.sessionCookies.read(request);
    if (!refreshToken) {
      throw new UnauthorizedException('Refresh session is missing');
    }
    try {
      const session = await this.authService.refresh(refreshToken, request);
      this.sessionCookies.apply(response, request, session);
      return session;
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        this.sessionCookies.clear(response, request);
      }
      throw error;
    }
  }

  @RateLimit({
    name: 'auth.refresh.logout',
    limit: 20,
    windowSec: 60,
    keyBy: 'ip',
  })
  @Post('refresh/logout')
  @HttpCode(HttpStatus.OK)
  @Header('cache-control', 'no-store')
  @Header('pragma', 'no-cache')
  async logoutWithRefreshToken(
    @Body() dto: RefreshTokenDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const refreshToken =
      dto?.refreshToken ?? this.sessionCookies.read(request);
    try {
      if (!refreshToken) return { ok: true };
      return await this.authService.logoutWithRefreshToken(
        refreshToken,
        request,
      );
    } finally {
      this.sessionCookies.clear(response, request);
    }
  }

  @RateLimit({
    name: 'auth.password.forgot',
    limit: 5,
    windowSec: 60,
    keyBy: 'ip',
  })
  @Post('password/forgot')
  @HttpCode(HttpStatus.ACCEPTED)
  @Header('cache-control', 'no-store')
  @Header('pragma', 'no-cache')
  forgotPassword(
    @Body() dto: ForgotPasswordDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.accountLifecycle.requestPasswordReset(dto.email, request);
  }

  @RateLimit({
    name: 'auth.password.reset',
    limit: 10,
    windowSec: 60,
    keyBy: 'ip',
  })
  @Post('password/reset')
  @HttpCode(HttpStatus.OK)
  @Header('cache-control', 'no-store')
  @Header('pragma', 'no-cache')
  resetPassword(
    @Body() dto: ResetPasswordDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.accountLifecycle.resetPassword(
      dto.token,
      dto.newPassword,
      request,
    );
  }

  @RateLimit({
    name: 'auth.email.verify',
    limit: 10,
    windowSec: 60,
    keyBy: 'ip',
  })
  @Post('email/verify')
  @HttpCode(HttpStatus.OK)
  @Header('cache-control', 'no-store')
  @Header('pragma', 'no-cache')
  verifyEmail(
    @Body() dto: VerifyEmailDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.accountLifecycle.verifyEmail(dto.token, request);
  }

  @RateLimit({
    name: 'auth.email.resend',
    limit: 3,
    windowSec: 300,
    keyBy: 'authorization-or-ip',
  })
  @Post('email/resend')
  @UseGuards(JwtAuthGuard)
  @HttpCode(HttpStatus.OK)
  @Header('cache-control', 'no-store')
  @Header('pragma', 'no-cache')
  resendEmailVerification(
    @CurrentUser() user: RequestUser,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.accountLifecycle.resendEmailVerification(user.sub, request);
  }

  @Get('me')
  @UseGuards(JwtAuthGuard)
  me(@CurrentUser() user: RequestUser) {
    return user;
  }

  @Get('contexts')
  @UseGuards(JwtAuthGuard)
  contexts(@CurrentUser() user: RequestUser) {
    return this.authService.contexts(user);
  }

  @Get('menus')
  @UseGuards(JwtAuthGuard)
  menus(
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.authService.menus(user, tenantContext);
  }

  @Get('permissions')
  @UseGuards(JwtAuthGuard)
  permissions(
    @CurrentUser() user: RequestUser,
    @CurrentTenantContext() tenantContext: TenantContext,
  ) {
    return this.authService.permissions(user, tenantContext);
  }

  @Post('switch-context')
  @UseGuards(JwtAuthGuard)
  @Header('cache-control', 'no-store')
  @Header('pragma', 'no-cache')
  async switchContext(
    @CurrentUser() user: RequestUser,
    @Body() dto: SwitchContextDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    const session = await this.authService.switchContext(user, dto, request);
    this.sessionCookies.apply(response, request, session);
    return session;
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard)
  async logout(
    @CurrentUser() user: RequestUser,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    try {
      return await this.authService.logout(user, request);
    } finally {
      this.sessionCookies.clear(response, request);
    }
  }

  @Post('change-password')
  @UseGuards(JwtAuthGuard)
  changePassword(
    @CurrentUser() user: RequestUser,
    @Body() dto: ChangePasswordDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.authService.changePassword(user, dto, request);
  }
}
