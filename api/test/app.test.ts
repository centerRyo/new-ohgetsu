import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { createApp } from '../src/app';
import type { Db } from '../src/db/client';
import { genres, ingredients, restaurants } from '../src/db/schema';
import { createFakeImageStore, createTestDb } from './helpers/db';

const TEAM = 'ohgetsu-test.cloudflareaccess.com';
const AUD = 'test-aud';
const ORIGIN = 'https://ohgetsu.com';

const baseEnv = {
  IMAGES_PUBLIC_URL: 'https://images.ohgetsu.com',
  ACCESS_TEAM_DOMAIN: TEAM,
  ACCESS_AUD: AUD,
};

let privateKey: CryptoKey;
let jwks: { keys: object[] };

beforeAll(async () => {
  const pair = await generateKeyPair('RS256');
  privateKey = pair.privateKey;
  jwks = {
    keys: [{ ...(await exportJWK(pair.publicKey)), kid: 'k1', alg: 'RS256' }],
  };
});

const signAccessJwt = (overrides: { aud?: string; iss?: string } = {}) =>
  new SignJWT({ email: 'admin@example.com' })
    .setProtectedHeader({ alg: 'RS256', kid: 'k1' })
    .setIssuer(overrides.iss ?? `https://${TEAM}`)
    .setAudience(overrides.aud ?? AUD)
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey);

describe('app', () => {
  let db: Db;
  let genreId: string;
  let app: ReturnType<typeof createApp>;
  let uploaded: ReturnType<typeof createFakeImageStore>['uploaded'];

  beforeEach(async () => {
    db = await createTestDb();
    [{ id: genreId }] = await db
      .insert(genres)
      .values({ name: '和食' })
      .returning();
    const fake = createFakeImageStore();
    uploaded = fake.uploaded;
    app = createApp({ db, images: fake.store });

    // Access の公開鍵（JWKS）の取得を差し替える
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: RequestInfo | URL) => {
        const url = String(input instanceof Request ? input.url : input);
        if (url === `https://${TEAM}/cdn-cgi/access/certs`) {
          return new Response(JSON.stringify(jwks), {
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return new Response('not found', { status: 404 });
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const request = (
    path: string,
    init: RequestInit = {},
    env: object = baseEnv
  ) => app.request(`${ORIGIN}${path}`, init, env);

  describe('公開 API', () => {
    it('ジャンルの一覧を返し、どのオリジンからも読める', async () => {
      const res = await request('/api/genres', {
        headers: { Origin: 'https://example.com' },
      });

      expect(res.status).toBe(200);
      expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
      expect(await res.json()).toEqual([{ id: genreId, name: '和食' }]);
    });

    it('公開の一覧は withDeleted を付けても営業停止中の店を返さない', async () => {
      await db.insert(restaurants).values([
        { name: '営業中', genreId },
        { name: '営業停止', genreId, deletedAt: '2026-01-01T00:00:00.000Z' },
      ]);

      const res = await request('/api/restaurants?withDeleted=true');
      const body = (await res.json()) as { name: string }[];

      expect(body.map((r) => r.name)).toEqual(['営業中']);
    });

    it('ingredientIds を複数（同じキーの繰り返し）で受け取れる', async () => {
      const [r] = await db
        .insert(restaurants)
        .values({ name: '店', genreId })
        .returning();
      const [a, b] = await db
        .insert(ingredients)
        .values([
          { name: '卵', pic: 'egg.png' },
          { name: '乳', pic: 'milk.png' },
        ])
        .returning();

      const res = await request(
        `/api/menus?restaurantId=${r.id}&ingredientIds=${a.id}&ingredientIds=${b.id}`
      );

      expect(res.status).toBe(200);
      expect(await res.json()).toEqual([]);
    });

    it('ないレストランは NestJS と同じ形の 404 を返す', async () => {
      const res = await request('/api/restaurants/missing');

      expect(res.status).toBe(404);
      expect(await res.json()).toEqual({
        statusCode: 404,
        message: 'Restaurant not found',
        error: 'Not Found',
      });
    });

    it('必須の入力がなければ 400', async () => {
      const res = await request('/api/menus');

      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({
        statusCode: 400,
        error: 'Bad Request',
      });
    });

    it('OpenAPI を /api/api-json で返す', async () => {
      const res = await request('/api/api-json');
      const doc = (await res.json()) as { paths: Record<string, unknown> };

      expect(Object.keys(doc.paths)).toEqual(
        expect.arrayContaining([
          '/restaurants',
          '/admin/restaurants',
          '/admin/menus/parse-pdf',
        ])
      );
    });
  });

  describe('管理 API の守り', () => {
    const createForm = () => {
      const form = new FormData();
      form.append('name', '新しい店');
      form.append('genreId', genreId);
      form.append('isOpen', 'true');
      // 生成クライアントは値のない項目を "undefined" という文字列で送ってくる
      form.append('pic', 'undefined');
      return form;
    };

    it('Access の JWT がなければ 403', async () => {
      const res = await request('/api/admin/restaurants', {
        method: 'POST',
        body: createForm(),
        headers: { Origin: ORIGIN },
      });

      expect(res.status).toBe(403);
    });

    it('AUD の違う JWT は 403', async () => {
      const res = await request('/api/admin/restaurants', {
        method: 'POST',
        body: createForm(),
        headers: {
          Origin: ORIGIN,
          'Cf-Access-Jwt-Assertion': await signAccessJwt({ aud: 'other' }),
        },
      });

      expect(res.status).toBe(403);
    });

    it('Access が設定されていなければ通さない（500）', async () => {
      const res = await request(
        '/api/admin/restaurants',
        {
          method: 'POST',
          body: createForm(),
          headers: {
            Origin: ORIGIN,
            'Cf-Access-Jwt-Assertion': await signAccessJwt(),
          },
        },
        { ...baseEnv, ACCESS_AUD: '' }
      );

      expect(res.status).toBe(500);
    });

    it('LOCAL_DEV を入れても localhost 以外では Access の確認を省かない', async () => {
      const res = await request(
        '/api/admin/restaurants',
        { method: 'POST', body: createForm(), headers: { Origin: ORIGIN } },
        { ...baseEnv, LOCAL_DEV: 'true' }
      );

      expect(res.status).toBe(403);
    });

    it('ほかのサイトからのフォーム送信は 403（CSRF）', async () => {
      const res = await request('/api/admin/restaurants', {
        method: 'POST',
        body: createForm(),
        headers: {
          Origin: 'https://evil.example.com',
          'Cf-Access-Jwt-Assertion': await signAccessJwt(),
        },
      });

      expect(res.status).toBe(403);
    });

    it('管理 API には CORS のヘッダーを付けない', async () => {
      const res = await request('/api/admin/restaurants', {
        headers: {
          Origin: 'https://example.com',
          'Cf-Access-Jwt-Assertion': await signAccessJwt(),
        },
      });

      expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
    });
  });

  describe('管理 API（Access を通ったとき）', () => {
    const adminHeaders = async () => ({
      Origin: ORIGIN,
      'Cf-Access-Jwt-Assertion': await signAccessJwt(),
    });

    it('レストランを作れる（"undefined" の画像は画像なしとして扱う）', async () => {
      const form = new FormData();
      form.append('name', '新しい店');
      form.append('genreId', genreId);
      form.append('isOpen', 'true');
      form.append('pic', 'undefined');

      const res = await request('/api/admin/restaurants', {
        method: 'POST',
        body: form,
        headers: await adminHeaders(),
      });

      expect(res.status).toBe(201);
      expect(await res.json()).toMatchObject({
        name: '新しい店',
        pic: null,
        deletedAt: null,
      });
      expect(uploaded).toHaveLength(0);
    });

    it('画像付きでレストランを作れる', async () => {
      const form = new FormData();
      form.append('name', '画像のある店');
      form.append('genreId', genreId);
      form.append('isOpen', 'false');
      form.append(
        'pic',
        new File([new Uint8Array([1, 2])], 'a.jpg', { type: 'image/jpeg' })
      );

      const res = await request('/api/admin/restaurants', {
        method: 'POST',
        body: form,
        headers: await adminHeaders(),
      });
      const body = (await res.json()) as {
        pic: string;
        deletedAt: string | null;
      };

      expect(res.status).toBe(201);
      expect(body.pic).toBe('https://images.test/restaurants/1');
      expect(body.deletedAt).not.toBeNull();
    });

    it('管理用の一覧は営業停止中の店も返す', async () => {
      await db.insert(restaurants).values([
        { name: '営業中', genreId },
        { name: '営業停止', genreId, deletedAt: '2026-01-01T00:00:00.000Z' },
      ]);

      const res = await request('/api/admin/restaurants', {
        headers: await adminHeaders(),
      });

      expect(((await res.json()) as unknown[]).length).toBe(2);
    });

    it('メニューを作り、multipart で更新し、削除できる', async () => {
      const [r] = await db
        .insert(restaurants)
        .values({ name: '店', genreId })
        .returning();
      const [egg, milk] = await db
        .insert(ingredients)
        .values([
          { name: '卵', pic: 'egg.png' },
          { name: '乳', pic: 'milk.png' },
        ])
        .returning();

      const created = await request('/api/admin/menus', {
        method: 'POST',
        body: JSON.stringify({
          restaurantId: r.id,
          menus: [{ name: 'オムライス', ingredientIds: [egg.id] }],
        }),
        headers: {
          ...(await adminHeaders()),
          'Content-Type': 'application/json',
        },
      });
      expect(created.status).toBe(201);
      const [menu] = (await created.json()) as { id: string }[];

      const form = new FormData();
      form.append('name', 'オムライス（大）');
      form.append('note', 'undefined');
      form.append('pic', 'undefined');
      form.append('ingredientIds', JSON.stringify([egg.id, milk.id]));
      const updated = await request(`/api/admin/menus/${menu.id}`, {
        method: 'PATCH',
        body: form,
        headers: await adminHeaders(),
      });
      expect(updated.status).toBe(200);
      const updatedBody = (await updated.json()) as {
        name: string;
        note: string | null;
        ingredients: { id: string }[];
      };
      expect(updatedBody.name).toBe('オムライス（大）');
      // "undefined" を文字列として保存しない
      expect(updatedBody.note).toBeNull();
      expect(updatedBody.ingredients).toHaveLength(2);

      const removed = await request(`/api/admin/menus/${menu.id}`, {
        method: 'DELETE',
        headers: await adminHeaders(),
      });
      expect(await removed.json()).toEqual({ result: true });
    });

    it('PDF の文字から表を組み立てる。表がなければ 422', async () => {
      const res = await request('/api/admin/menus/parse-pdf', {
        method: 'POST',
        body: JSON.stringify({
          pages: [[{ x: 10, y: 10, str: '説明だけのページ' }]],
        }),
        headers: {
          ...(await adminHeaders()),
          'Content-Type': 'application/json',
        },
      });

      expect(res.status).toBe(422);
      expect(await res.json()).toMatchObject({ statusCode: 422 });
    });

    it('PDF の文字が空なら 400', async () => {
      const res = await request('/api/admin/menus/parse-pdf', {
        method: 'POST',
        body: JSON.stringify({ pages: [] }),
        headers: {
          ...(await adminHeaders()),
          'Content-Type': 'application/json',
        },
      });

      expect(res.status).toBe(400);
    });
  });
});
