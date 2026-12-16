import {
  Body,
  Controller,
  Get,
  Header,
  Param,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import { Response } from 'express';
import { RateLimit } from '../../common/decorators/rate-limit.decorator';
import { AuthenticatedRequest } from '../../common/types/authenticated-request';
import { OAuthExchangeDto } from './dto/oauth-exchange.dto';
import { OAuthService } from './oauth.service';
import { SessionCookieService } from './session-cookie.service';

@Controller('auth/oauth')
export class OAuthController {
  constructor(
    private readonly oauth: OAuthService,
    private readonly sessionCookies: SessionCookieService,
  ) {}

  @RateLimit({
    name: 'auth.oauth.start',
    limit: 20,
    windowSec: 60,
    keyBy: 'ip',
  })
  @Get(':provider/start')
  async start(
    @Param('provider') provider: string,
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
  ) {
    const result = await this.oauth.start(provider, request);
    if (result.setCookie) {
      // Set-Cookie is the intended secure transport for the short-lived OAuth
      // state; the cookie is HttpOnly and contains a random high-entropy value.
      // codeql[js/clear-text-storage-of-sensitive-data]
      response.append('set-cookie', result.setCookie);
    }
    this.redirect(response, result.location);
  }

  @RateLimit({
    name: 'auth.oauth.callback',
    limit: 30,
    windowSec: 60,
    keyBy: 'ip',
  })
  @Get(':provider/callback')
  async callback(
    @Param('provider') provider: string,
    @Query() query: Record<string, unknown>,
    @Req() request: AuthenticatedRequest,
    @Res() response: Response,
  ) {
    const result = await this.oauth.callback(provider, query, request);
    if (result.setCookie) {
      response.append('set-cookie', result.setCookie);
    }
    if (result.clearCookie) {
      response.append('set-cookie', result.clearCookie);
    }
    this.redirect(response, result.location);
  }

  @RateLimit({
    name: 'auth.oauth.exchange',
    limit: 20,
    windowSec: 60,
    keyBy: 'ip',
  })
  @Post('exchange')
  @Header('cache-control', 'no-store')
  async exchange(
    @Body() body: OAuthExchangeDto,
    @Req() request: AuthenticatedRequest,
    @Res({ passthrough: true }) response: Response,
  ) {
    try {
      const session = await this.oauth.exchange(body.code, request);
      this.sessionCookies.apply(response, request, session);
      return session;
    } finally {
      response.append(
        'set-cookie',
        this.oauth.clearExchangeCookie(request),
      );
    }
  }

  private redirect(response: Response, location: string) {
    response.setHeader('cache-control', 'no-store');
    response.setHeader('pragma', 'no-cache');
    response.setHeader('referrer-policy', 'no-referrer');
    response.redirect(302, location);
  }
}
