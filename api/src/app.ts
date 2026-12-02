import { OpenAPIHono } from '@hono/zod-openapi';
import { Hono, type Context } from 'hono';
import { cors } from 'hono/cors';
import { csrf } from 'hono/csrf';
import { HTTPException } from 'hono/http-exception';
import { createDb, type Db } from './db/client';
import { HttpError } from './lib/http-error';
import { createR2ImageStore, type ImageStore } from './lib/images';
import { isLocalDev } from './lib/local-dev';
import { requireAccess } from './middleware/access';
import { registerAdminRoutes } from './routes/admin';
import { registerPublicRoutes } from './routes/public';
import type { AppEnv } from './types';

/** テストでは DB と画像の保存先を差し替える */
type Deps = { db?: Db; images?: ImageStore };

const errorResponse = (c: Context<AppEnv>, error: unknown) => {
  if (error instanceof HttpError) {
    return c.json(error.toBody(), error.status);
  }
  // Hono の組み込みのミドルウェア（csrf など）が投げる例外
  if (error instanceof HTTPException) {
    const status = error.status;
    return c.json(
      new HttpError(status, error.message || 'Forbidden').toBody(),
      status
    );
  }
  console.error(error);
  return c.json(
    {
      statusCode: 500,
      message: 'Internal server error',
      error: 'Internal Server Error',
    },
    500
  );
};

export const createApp = (deps: Deps = {}) => {
  const api = new OpenAPIHono<AppEnv>({
    // 入力の検証エラーは NestJS（ValidationPipe）と同じ形の 400 にする
    defaultHook: (result, c) => {
      if (!result.success) {
        const messages = result.error.issues.map((issue) =>
          issue.path.length > 0
            ? `${issue.path.join('.')}: ${issue.message}`
            : issue.message
        );
        return c.json(
          { statusCode: 400, message: messages, error: 'Bad Request' },
          400
        );
      }
    },
  });

  api.use('*', async (c, next) => {
    const imagesBaseUrl = isLocalDev(c)
      ? `${new URL(c.req.url).origin}/api/images`
      : c.env.IMAGES_PUBLIC_URL;
    c.set('db', deps.db ?? createDb(c.env.DB));
    c.set(
      'images',
      deps.images ?? createR2ImageStore(c.env.IMAGES, imagesBaseUrl)
    );
    await next();
  });

  // ── 管理用（/api/admin/*）──
  // 手元の開発では web（localhost:3000）から別のオリジンで呼ぶので CORS を開ける。
  // 本番は同じオリジン（ohgetsu.com）なので CORS は不要で、開けない。
  api.use('/admin/*', async (c, next) =>
    isLocalDev(c) ? cors()(c, next) : next()
  );
  // ほかのサイトからフォームで送られる書き込み（CSRF）を弾く
  api.use(
    '/admin/*',
    csrf({
      origin: (origin, c) =>
        origin === new URL(c.req.url).origin ||
        (isLocalDev(c as Context<AppEnv>) &&
          /^http:\/\/localhost:\d+$/.test(origin)),
    })
  );
  api.use('/admin/*', requireAccess());

  // ── 公開（読み取りだけ）──
  // NestJS のときと同じく、どのオリジンからでも読めるようにする
  api.use('*', async (c, next) =>
    new URL(c.req.url).pathname.startsWith('/api/admin/')
      ? next()
      : cors()(c, next)
  );

  registerPublicRoutes(api);
  registerAdminRoutes(api);

  // 手元の開発でだけ、R2 の画像を Worker から返す（本番は images.ohgetsu.com から配信する）
  api.get('/images/:key{.+}', async (c) => {
    if (!isLocalDev(c)) return c.notFound();
    const object = await c.env.IMAGES.get(c.req.param('key'));
    if (!object) return c.notFound();
    return c.body(object.body, 200, {
      'Content-Type':
        object.httpMetadata?.contentType ?? 'application/octet-stream',
    });
  });

  // web の型付きクライアントはここから作る（web/scripts/ApiTypeGenerator.mjs）
  api.doc('/api-json', {
    openapi: '3.0.0',
    info: {
      title: 'ohgetsu API',
      description: 'ohgetsu API description',
      version: '1.0',
    },
  });

  api.onError((error, c) => errorResponse(c, error));

  const app = new Hono<AppEnv>();
  app.route('/api', api);
  app.onError((error, c) => errorResponse(c, error));
  app.notFound((c) =>
    c.json({ statusCode: 404, message: 'Not Found', error: 'Not Found' }, 404)
  );
  return app;
};
