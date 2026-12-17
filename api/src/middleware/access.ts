import { createMiddleware } from 'hono/factory';
import { createRemoteJWKSet, jwtVerify } from 'jose';
import { HttpError } from '../lib/http-error';
import { isLocalDev } from '../lib/local-dev';
import type { AppEnv } from '../types';

const jwksByIssuer = new Map<string, ReturnType<typeof createRemoteJWKSet>>();

const getJwks = (issuer: string) => {
  let jwks = jwksByIssuer.get(issuer);
  if (!jwks) {
    jwks = createRemoteJWKSet(new URL(`${issuer}/cdn-cgi/access/certs`));
    jwksByIssuer.set(issuer, jwks);
  }
  return jwks;
};

/**
 * Cloudflare Access を通ってきたリクエストだけを通す。
 *
 * Access は ohgetsu.com/api/admin/* の手前でログインを求めるが、
 * それを迂回された場合に備えて、Access が付ける JWT（Cf-Access-Jwt-Assertion）を
 * ここでも確かめる。設定が欠けていれば通さない（fail closed）。
 */
export const requireAccess = () =>
  createMiddleware<AppEnv>(async (c, next) => {
    if (isLocalDev(c)) return next();

    // wrangler types は vars の初期値（空文字）を型にするので string として扱う
    const team: string = c.env.ACCESS_TEAM_DOMAIN;
    const audience: string = c.env.ACCESS_AUD;
    if (!team || !audience) {
      throw new HttpError(500, 'Cloudflare Access が設定されていません');
    }

    const token = c.req.header('Cf-Access-Jwt-Assertion');
    if (!token) throw new HttpError(403, 'Forbidden');

    const issuer = `https://${team.replace(/^https?:\/\//, '').replace(/\/$/, '')}`;
    try {
      await jwtVerify(token, getJwks(issuer), { issuer, audience });
    } catch {
      throw new HttpError(403, 'Forbidden');
    }

    await next();
  });
