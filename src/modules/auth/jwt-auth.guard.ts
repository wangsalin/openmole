import {
  ExecutionContext,
  ForbiddenException,
  Injectable,
} from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import {
  AuthenticatedRequest,
  TenantContext,
} from '../../common/types/authenticated-request';
import { resolveTenantContext } from '../../common/tenant-context';
import { PrismaService } from '../prisma/prisma.service';

export async function assertActiveTenantContextScope(
  prisma: PrismaService,
  tenantContext: TenantContext,
) {
  if (!tenantContext.isPlatform) return;
  if (!tenantContext.appId) {
    throw new ForbiddenException('Invalid tenant context');
  }

  const app = await prisma.app.findFirst({
    where: {
      id: tenantContext.appId,
      status: 'active',
    },
    select: { id: true },
  });
  if (!app) {
    throw new ForbiddenException('Invalid tenant context');
  }

  if (!tenantContext.tenantId) return;
  const tenant = await prisma.tenant.findFirst({
    where: {
      id: tenantContext.tenantId,
      appId: tenantContext.appId,
      status: 'active',
      deletedAt: null,
    },
    select: { id: true },
  });
  if (!tenant) {
    throw new ForbiddenException('Invalid tenant context');
  }
}

@Injectable()
export class JwtAuthGuard extends AuthGuard('jwt') {
  constructor(private readonly prisma: PrismaService) {
    super();
  }

  async canActivate(context: ExecutionContext) {
    const authenticated = await super.canActivate(context);
    if (!authenticated) return false;

    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    if (request.user) {
      const tenantContext = resolveTenantContext(
        request.user,
        request.headers,
      );
      await assertActiveTenantContextScope(this.prisma, tenantContext);
      request.tenantContext = tenantContext;
    }
    return true;
  }
}
