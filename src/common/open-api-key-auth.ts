import {
  ForbiddenException,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiKey } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import { ModuleRegistryService } from './modules/module-registry.service';
import { AuthenticatedRequest } from './types/authenticated-request';
import { PrismaService } from '../modules/prisma/prisma.service';

export interface OpenApiKeyAuthOptions {
  moduleId: string;
  requiredScope: string;
  acceptedScopes?: readonly string[];
}

export async function authenticateOpenApiKey(
  prisma: PrismaService,
  moduleRegistry: ModuleRegistryService,
  request: AuthenticatedRequest,
  options: OpenApiKeyAuthOptions,
): Promise<ApiKey> {
  const rawKey = extractApiKey(request);
  if (!rawKey) {
    throw new UnauthorizedException('Missing API key');
  }

  const candidates = await prisma.apiKey.findMany({
    where: {
      keyPrefix: rawKey.slice(0, 10),
      status: 'active',
    },
  });

  for (const candidate of candidates) {
    if (!(await bcrypt.compare(rawKey, candidate.keyHash))) {
      continue;
    }
    if (candidate.expiresAt && candidate.expiresAt < new Date()) {
      throw new UnauthorizedException('API key expired');
    }

    assertScope(candidate, options);

    const app = await prisma.app.findFirst({
      where: {
        id: candidate.appId,
        status: 'active',
        deletedAt: null,
      },
      select: { id: true },
    });
    if (!app) {
      throw workspaceInactive();
    }

    if (candidate.tenantId) {
      const tenant = await prisma.tenant.findFirst({
        where: {
          id: candidate.tenantId,
          appId: candidate.appId,
          status: 'active',
          deletedAt: null,
        },
        select: { id: true },
      });
      if (!tenant) {
        throw workspaceInactive();
      }
    }

    await moduleRegistry.assertModuleEnabled(options.moduleId, {
      appId: candidate.appId,
      tenantId: candidate.tenantId,
    });
    await prisma.apiKey.update({
      where: { id: candidate.id },
      data: { lastUsedAt: new Date() },
    });
    return candidate;
  }

  throw new UnauthorizedException('Invalid API key');
}

function extractApiKey(request: AuthenticatedRequest) {
  const direct = request.headers['x-api-key'];
  if (typeof direct === 'string' && direct) {
    return direct;
  }

  const authorization = request.headers.authorization;
  if (typeof authorization === 'string') {
    const [scheme, token] = authorization.split(' ');
    if (scheme?.toLowerCase() === 'bearer' && token) {
      return token;
    }
  }
  return undefined;
}

function assertScope(apiKey: ApiKey, options: OpenApiKeyAuthOptions) {
  const acceptedScopes = new Set([
    options.requiredScope,
    ...(options.acceptedScopes ?? []),
  ]);
  if (apiKey.scopes.some((scope) => acceptedScopes.has(scope))) {
    return;
  }
  throw new ForbiddenException('API key scope is not allowed');
}

function workspaceInactive() {
  return new ForbiddenException({
    code: 'API_KEY_WORKSPACE_INACTIVE',
    message: 'API key workspace is inactive or unavailable',
  });
}
