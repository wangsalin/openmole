import { Injectable } from '@nestjs/common';
import { Response } from 'express';
import { AuthenticatedRequest } from '../../common/types/authenticated-request';

export const REFRESH_SESSION_COOKIE_NAME = 'openmole_refresh';

interface RefreshableSession {
  refreshToken?: string;
  refreshExpiresAt?: Date;
  expiresAt?: Date;
}

@Injectable()
export class SessionCookieService {
  read(request: AuthenticatedRequest) {
    const rawHeader = request.headers.cookie;
    const header = Array.isArray(rawHeader)
      ? rawHeader.join('; ')
      : rawHeader;
    if (!header) return undefined;

    for (const part of header.split(';')) {
      const separator = part.indexOf('=');
      if (separator <= 0) continue;
      const name = part.slice(0, separator).trim();
      if (name !== REFRESH_SESSION_COOKIE_NAME) continue;
      const value = part.slice(separator + 1).trim();
      if (!value) return undefined;
      try {
        return decodeURIComponent(value);
      } catch {
        return undefined;
      }
    }
    return undefined;
  }

  apply(
    response: Response,
    request: AuthenticatedRequest,
    session: unknown,
  ) {
    if (!session || typeof session !== 'object') return;
    const candidate = session as RefreshableSession;
    if (
      typeof candidate.refreshToken !== 'string' ||
      candidate.refreshToken.length < 32
    ) {
      return;
    }

    const expiresAt = candidate.refreshExpiresAt ?? candidate.expiresAt;
    const maxAge = expiresAt
      ? Math.max(
          1,
          Math.min(
            31_536_000,
            Math.floor((expiresAt.getTime() - Date.now()) / 1000),
          ),
        )
      : 86_400;
    // HttpOnly keeps the refresh token inaccessible to browser JavaScript;
    // SameSite=Strict limits cross-site delivery and HTTPS adds Secure.
    // codeql[js/clear-text-storage-of-sensitive-data]
    response.append(
      'set-cookie',
      [
        `${REFRESH_SESSION_COOKIE_NAME}=${encodeURIComponent(candidate.refreshToken)}`,
        'Path=/auth',
        'HttpOnly',
        'SameSite=Strict',
        `Max-Age=${maxAge}`,
        'Priority=High',
        ...(request.protocol === 'https' ? ['Secure'] : []),
      ].join('; '),
    );
  }

  clear(response: Response, request: AuthenticatedRequest) {
    response.append(
      'set-cookie',
      [
        `${REFRESH_SESSION_COOKIE_NAME}=`,
        'Path=/auth',
        'HttpOnly',
        'SameSite=Strict',
        'Max-Age=0',
        'Priority=High',
        ...(request.protocol === 'https' ? ['Secure'] : []),
      ].join('; '),
    );
  }
}
