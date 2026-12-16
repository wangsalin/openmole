import assert from 'node:assert/strict';
import test from 'node:test';
import { Response } from 'express';
import { AuthenticatedRequest } from '../../common/types/authenticated-request';
import {
  REFRESH_SESSION_COOKIE_NAME,
  SessionCookieService,
} from './session-cookie.service';

function responseRecorder() {
  const headers: Array<[string, string]> = [];
  return {
    headers,
    response: {
      append(name: string, value: string) {
        headers.push([name, value]);
      },
    } as unknown as Response,
  };
}

test('SessionCookieService reads only the dedicated refresh cookie', () => {
  const service = new SessionCookieService();
  const request = {
    headers: {
      cookie: `theme=dark; ${REFRESH_SESSION_COOKIE_NAME}=${encodeURIComponent('r'.repeat(40))}; locale=en-US`,
    },
  } as unknown as AuthenticatedRequest;

  assert.equal(service.read(request), 'r'.repeat(40));
});

test('SessionCookieService writes an HttpOnly SameSite cookie over HTTPS', () => {
  const service = new SessionCookieService();
  const recorder = responseRecorder();
  const request = {
    headers: {},
    protocol: 'https',
  } as unknown as AuthenticatedRequest;

  service.apply(recorder.response, request, {
    refreshToken: 'r'.repeat(40),
    refreshExpiresAt: new Date(Date.now() + 60_000),
  });

  assert.equal(recorder.headers.length, 1);
  const [name, cookie] = recorder.headers[0];
  assert.equal(name, 'set-cookie');
  assert.match(cookie, /^openmole_refresh=/);
  assert.match(cookie, /; Path=\/auth/);
  assert.match(cookie, /; HttpOnly/);
  assert.match(cookie, /; SameSite=Strict/);
  assert.match(cookie, /; Secure/);
});

test('SessionCookieService clears the refresh cookie without exposing a value', () => {
  const service = new SessionCookieService();
  const recorder = responseRecorder();
  const request = {
    headers: {},
    protocol: 'http',
  } as unknown as AuthenticatedRequest;

  service.clear(recorder.response, request);

  const [, cookie] = recorder.headers[0];
  assert.match(cookie, /^openmole_refresh=;/);
  assert.match(cookie, /; Max-Age=0/);
  assert.doesNotMatch(cookie, /; Secure/);
});
