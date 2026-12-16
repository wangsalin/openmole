import { BullModule } from '@nestjs/bullmq';
import { MiddlewareConsumer, Module, NestModule } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { RateLimitGuard } from './common/guards/rate-limit.guard';
import { HttpLoggingInterceptor } from './common/interceptors/http-logging.interceptor';
import { MaintenanceModeMiddleware } from './common/middleware/maintenance-mode.middleware';
import { RequestIdMiddleware } from './common/middleware/request-id.middleware';
import { SecurityHeadersMiddleware } from './common/middleware/security-headers.middleware';
import { SecurityModule } from './common/security.module';
import { ModulesModule } from './common/modules/modules.module';
import { MetricsMiddleware } from './common/observability/metrics.middleware';
import { ObservabilityModule } from './common/observability/observability.module';
import { AuditInterceptor } from './common/interceptors/audit.interceptor';
import { TenantContextInterceptor } from './common/interceptors/tenant-context.interceptor';
import { AiCenterModule } from './modules/ai-center/ai-center.module';
import { AppCenterModule } from './modules/app-center/app-center.module';
import { AuditModule } from './modules/audit/audit.module';
import { AuthModule } from './modules/auth/auth.module';
import { BillingModule } from './modules/billing/billing.module';
import { DashboardModule } from './modules/dashboard/dashboard.module';
import { DeveloperModule } from './modules/developer/developer.module';
import { FinOpsModule } from './modules/finops/finops.module';
import { HealthModule } from './modules/health/health.module';
import { IdentityModule } from './modules/identity/identity.module';
import { KnowledgeModule } from './modules/knowledge/knowledge.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { PermissionModule } from './modules/permission/permission.module';
import { PlatformModule } from './modules/platform/platform.module';
import { PrismaModule } from './modules/prisma/prisma.module';
import { ScenarioModule } from './modules/scenario-catalog/scenario.module';
import { SupportModule } from './modules/support/support.module';
import { SystemModule } from './modules/system/system.module';
import { TasksModule } from './modules/tasks/tasks.module';
import { TenancyModule } from './modules/tenancy/tenancy.module';
import { UsageModule } from './modules/usage/usage.module';
import { VerificationModule } from './modules/verification/verification.module';
import { isAiModuleEnabled } from './common/config/deployment-profile';

const configuration = ConfigModule.forRoot({ isGlobal: true });
const enableAi = isAiModuleEnabled({ get: (key) => process.env[key] });
const aiModules = enableAi
  ? [AiCenterModule, KnowledgeModule, ScenarioModule]
  : [];

@Module({
  imports: [
    configuration,
    BullModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: {
          host: config.get<string>('REDIS_HOST') ?? 'localhost',
          port: config.get<number>('REDIS_PORT') ?? 6379,
        },
      }),
    }),
    ...aiModules,
    PrismaModule,
    SecurityModule,
    ObservabilityModule,
    ModulesModule,
    AuthModule,
    IdentityModule,
    AppCenterModule,
    TenancyModule,
    PermissionModule,
    PlatformModule,
    BillingModule,
    UsageModule,
    FinOpsModule,
    VerificationModule,
    DeveloperModule,
    NotificationsModule,
    SupportModule,
    HealthModule,
    TasksModule,
    AuditModule,
    SystemModule,
    DashboardModule,
  ],
  providers: [
    MaintenanceModeMiddleware,
    MetricsMiddleware,
    {
      provide: APP_FILTER,
      useClass: GlobalExceptionFilter,
    },
    {
      provide: APP_GUARD,
      useClass: RateLimitGuard,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: HttpLoggingInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: TenantContextInterceptor,
    },
    {
      provide: APP_INTERCEPTOR,
      useClass: AuditInterceptor,
    },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer) {
    consumer
      .apply(
        SecurityHeadersMiddleware,
        RequestIdMiddleware,
        MetricsMiddleware,
        MaintenanceModeMiddleware,
      )
      .forRoutes('*');
  }
}
