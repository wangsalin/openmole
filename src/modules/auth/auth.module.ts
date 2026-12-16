import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { PassportModule } from '@nestjs/passport';
import { AuthAdminController } from './auth-admin.controller';
import { AuthController } from './auth.controller';
import { AuthPolicyService } from './auth-policy.service';
import { AuthService } from './auth.service';
import { JwtStrategy } from './jwt.strategy';
import { AuditModule } from '../audit/audit.module';
import { resolveJwtSecret } from '../../common/config/deployment-profile';
import { SessionService } from './session.service';
import { SessionCookieService } from './session-cookie.service';
import { OAuthController } from './oauth.controller';
import { OAuthService } from './oauth.service';
import { MfaController } from './mfa.controller';
import { MfaService } from './mfa.service';
import { AccountLifecycleService } from './account-lifecycle.service';
import { AuthMailService } from './auth-mail.service';
import {
  MAIL_DELIVERY,
  createMailDelivery,
} from './mail-delivery';

@Module({
  imports: [
    ConfigModule,
    AuditModule,
    PassportModule,
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        secret: resolveJwtSecret(config),
        signOptions: {
          expiresIn: (config.get<string>('JWT_EXPIRES_IN') ?? '7d') as never,
        },
      }),
    }),
  ],
  controllers: [
    AuthController,
    AuthAdminController,
    OAuthController,
    MfaController,
  ],
  providers: [
    AuthService,
    AuthPolicyService,
    AuthMailService,
    AccountLifecycleService,
    SessionService,
    SessionCookieService,
    OAuthService,
    MfaService,
    JwtStrategy,
    {
      provide: MAIL_DELIVERY,
      inject: [ConfigService],
      useFactory: createMailDelivery,
    },
  ],
  exports: [
    AuthService,
    AuthPolicyService,
    AuthMailService,
    AccountLifecycleService,
    MfaService,
    MAIL_DELIVERY,
  ],
})
export class AuthModule {}
