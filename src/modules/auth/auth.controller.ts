import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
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

@Controller('auth')
export class AuthController {
  constructor(
    private readonly authService: AuthService,
    private readonly authPolicy: AuthPolicyService,
    private readonly accountLifecycle: AccountLifecycleService,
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
  login(@Body() dto: LoginDto, @Req() request: AuthenticatedRequest) {
    return this.authService.login(dto, request);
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
  refresh(@Body() dto: RefreshTokenDto, @Req() request: AuthenticatedRequest) {
    return this.authService.refresh(dto.refreshToken, request);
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
  logoutWithRefreshToken(
    @Body() dto: RefreshTokenDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.authService.logoutWithRefreshToken(
      dto.refreshToken,
      request,
    );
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
  switchContext(
    @CurrentUser() user: RequestUser,
    @Body() dto: SwitchContextDto,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.authService.switchContext(user, dto, request);
  }

  @Post('logout')
  @UseGuards(JwtAuthGuard)
  logout(
    @CurrentUser() user: RequestUser,
    @Req() request: AuthenticatedRequest,
  ) {
    return this.authService.logout(user, request);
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
