import type { Context } from 'hono';
import type { AppEnv } from '../types';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * 手元の開発中か。LOCAL_DEV が "true" で、かつ localhost へのリクエストのときだけ true。
 * 本番で LOCAL_DEV を誤って入れても、ohgetsu.com へのリクエストでは効かない。
 */
export const isLocalDev = (c: Context<AppEnv>) =>
  c.env.LOCAL_DEV === 'true' && LOCAL_HOSTS.has(new URL(c.req.url).hostname);
