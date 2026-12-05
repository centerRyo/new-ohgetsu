import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import { ingredients } from '../db/schema';
import { parsePages } from '../pdf-parse/parse';
import {
  CreateMenuSchema,
  CreateRestaurantSchema,
  DeleteMenuSchema,
  ErrorSchema,
  IdParamSchema,
  MenuSchema,
  ParsePdfResultSchema,
  ParsePdfSchema,
  RestaurantSchema,
  SearchRestaurantsQuerySchema,
  UpdateMenuSchema,
  UpdateRestaurantSchema,
} from '../schemas';
import { createMenus, removeMenu, updateMenu } from '../services/menus';
import {
  createRestaurant,
  findRestaurants,
  updateRestaurant,
} from '../services/restaurants';
import type { AppEnv } from '../types';

const json = <T extends z.ZodType>(schema: T, description: string) => ({
  content: { 'application/json': { schema } },
  description,
});

const errors = {
  400: json(ErrorSchema, '入力が正しくない'),
  403: json(ErrorSchema, 'Cloudflare Access を通っていない'),
  404: json(ErrorSchema, '見つからない'),
};

/** restaurant の行（ジャンルなし）を返すときの形 */
const RestaurantRowSchema = RestaurantSchema.omit({ genre: true });

/**
 * 管理画面から呼ぶ API。/api/admin/* は Cloudflare Access で守り、
 * Worker でも Access の JWT を確かめる（app.ts で requireAccess を付ける）。
 */
export const registerAdminRoutes = (app: OpenAPIHono<AppEnv>) => {
  app.openapi(
    createRoute({
      method: 'get',
      path: '/admin/restaurants',
      tags: ['restaurants'],
      operationId: 'restaurantsControllerFindForAdmin',
      summary: '営業停止中も含めてレストラン一覧を取得する（管理画面用）',
      request: { query: SearchRestaurantsQuerySchema },
      responses: {
        200: json(z.array(RestaurantSchema), 'レストランの一覧'),
        403: errors[403],
      },
    }),
    async (c) => {
      const { search_query } = c.req.valid('query');
      return c.json(
        await findRestaurants(c.var.db, {
          searchQuery: search_query,
          withDeleted: true,
        }),
        200
      );
    }
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/admin/restaurants',
      tags: ['restaurants'],
      operationId: 'restaurantsControllerCreate',
      summary: 'レストランを作成する',
      request: {
        body: {
          content: {
            'multipart/form-data': { schema: CreateRestaurantSchema },
          },
        },
      },
      responses: {
        201: json(RestaurantRowSchema, '作成したレストラン'),
        400: errors[400],
        403: errors[403],
      },
    }),
    async (c) => {
      const { pic, ...data } = c.req.valid('form');
      return c.json(
        await createRestaurant(c.var.db, c.var.images, data, pic),
        201
      );
    }
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/admin/restaurants/{id}',
      tags: ['restaurants'],
      operationId: 'restaurantsControllerUpdate',
      summary: 'レストランを更新する',
      request: {
        params: IdParamSchema,
        body: {
          content: {
            'multipart/form-data': { schema: UpdateRestaurantSchema },
          },
        },
      },
      responses: {
        200: json(RestaurantRowSchema, '更新したレストラン'),
        ...errors,
      },
    }),
    async (c) => {
      const { pic, ...data } = c.req.valid('form');
      return c.json(
        await updateRestaurant(
          c.var.db,
          c.var.images,
          c.req.valid('param').id,
          data,
          pic
        ),
        200
      );
    }
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/admin/menus',
      tags: ['menus'],
      operationId: 'menusControllerCreate',
      summary: 'アレルギー情報を含んだメニューを作成する',
      request: {
        body: { content: { 'application/json': { schema: CreateMenuSchema } } },
      },
      responses: {
        201: json(z.array(MenuSchema), '作成したメニュー'),
        ...errors,
      },
    }),
    async (c) =>
      c.json(
        await createMenus(c.var.db, c.var.images, c.req.valid('json')),
        201
      )
  );

  app.openapi(
    createRoute({
      method: 'post',
      path: '/admin/menus/parse-pdf',
      tags: ['menus'],
      operationId: 'menusControllerParsePdf',
      summary: 'アレルゲン表PDFの文字から、メニュー候補を組み立てる',
      description:
        'ブラウザで PDF から取り出した文字と座標（ページごと）を受け取り、メニュー×アレルゲンの表を組み立てる。DBには登録しない。',
      request: {
        body: { content: { 'application/json': { schema: ParsePdfSchema } } },
      },
      responses: {
        200: json(ParsePdfResultSchema, '解析結果'),
        400: errors[400],
        403: errors[403],
        422: json(ErrorSchema, '表を認識できない'),
      },
    }),
    async (c) => {
      const master = await c.var.db
        .select({ id: ingredients.id, name: ingredients.name })
        .from(ingredients);
      return c.json(parsePages(c.req.valid('json').pages, master), 200);
    }
  );

  app.openapi(
    createRoute({
      method: 'patch',
      path: '/admin/menus/{id}',
      tags: ['menus'],
      operationId: 'menusControllerUpdate',
      summary: 'メニューを更新する',
      request: {
        params: IdParamSchema,
        body: {
          content: { 'multipart/form-data': { schema: UpdateMenuSchema } },
        },
      },
      responses: { 200: json(MenuSchema, '更新したメニュー'), ...errors },
    }),
    async (c) => {
      const { pic, ...data } = c.req.valid('form');
      return c.json(
        await updateMenu(
          c.var.db,
          c.var.images,
          c.req.valid('param').id,
          data,
          pic
        ),
        200
      );
    }
  );

  app.openapi(
    createRoute({
      method: 'delete',
      path: '/admin/menus/{id}',
      tags: ['menus'],
      operationId: 'menusControllerRemove',
      summary: 'メニューを削除する',
      request: { params: IdParamSchema },
      responses: {
        200: json(DeleteMenuSchema, '削除した'),
        403: errors[403],
        404: errors[404],
      },
    }),
    async (c) => {
      await removeMenu(c.var.db, c.req.valid('param').id);
      return c.json({ result: true }, 200);
    }
  );
};
