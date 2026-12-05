import { createRoute, OpenAPIHono, z } from '@hono/zod-openapi';
import {
  ErrorSchema,
  FindMenusQuerySchema,
  GenreSchema,
  IdParamSchema,
  IngredientSchema,
  MenuSchema,
  RestaurantSchema,
  SearchRestaurantsQuerySchema,
} from '../schemas';
import { findAllGenres, findAllIngredients } from '../services/master';
import { findMenu, findMenus } from '../services/menus';
import { findRestaurant, findRestaurants } from '../services/restaurants';
import type { AppEnv } from '../types';

const json = <T extends z.ZodType>(schema: T, description: string) => ({
  content: { 'application/json': { schema } },
  description,
});

const notFound = json(ErrorSchema, '見つからない');

/** 誰でも読める API（検索画面などから呼ぶ） */
export const registerPublicRoutes = (app: OpenAPIHono<AppEnv>) => {
  app.openapi(
    createRoute({
      method: 'get',
      path: '/ingredients',
      tags: ['ingredients'],
      operationId: 'ingredientsControllerFindAll',
      summary: '原材料を取得する',
      responses: {
        200: json(z.array(IngredientSchema), 'アレルギー情報の一覧'),
      },
    }),
    async (c) => c.json(await findAllIngredients(c.var.db), 200)
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/genres',
      tags: ['genres'],
      operationId: 'genresControllerFindAll',
      summary: 'ジャンル一覧を取得する',
      responses: { 200: json(z.array(GenreSchema), 'ジャンルの一覧') },
    }),
    async (c) => c.json(await findAllGenres(c.var.db), 200)
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/restaurants',
      tags: ['restaurants'],
      operationId: 'restaurantsControllerFind',
      summary: 'レストラン一覧を取得する',
      description:
        '検索キーワードがある場合、レストラン名で部分一致検索を行う。営業停止中の店は含めない',
      request: { query: SearchRestaurantsQuerySchema },
      responses: { 200: json(z.array(RestaurantSchema), 'レストランの一覧') },
    }),
    async (c) => {
      const { search_query } = c.req.valid('query');
      return c.json(
        await findRestaurants(c.var.db, { searchQuery: search_query }),
        200
      );
    }
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/restaurants/{id}',
      tags: ['restaurants'],
      operationId: 'restaurantsControllerFindOne',
      summary: 'レストランを取得する',
      request: { params: IdParamSchema },
      responses: {
        200: json(RestaurantSchema, 'レストラン'),
        404: notFound,
      },
    }),
    async (c) =>
      c.json(await findRestaurant(c.var.db, c.req.valid('param').id), 200)
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/menus',
      tags: ['menus'],
      operationId: 'menusControllerFindAll',
      summary: '指定されたアレルギー情報を含まないメニュー一覧を取得する',
      request: { query: FindMenusQuerySchema },
      responses: { 200: json(z.array(MenuSchema), 'メニューの一覧') },
    }),
    async (c) => {
      const { restaurantId, ingredientIds } = c.req.valid('query');
      return c.json(
        await findMenus(c.var.db, {
          restaurantId,
          excludeIngredientIds: ingredientIds,
        }),
        200
      );
    }
  );

  app.openapi(
    createRoute({
      method: 'get',
      path: '/menus/{id}',
      tags: ['menus'],
      operationId: 'menusControllerFindOne',
      summary: '指定されたメニューを取得する',
      request: { params: IdParamSchema },
      responses: { 200: json(MenuSchema, 'メニュー'), 404: notFound },
    }),
    async (c) => c.json(await findMenu(c.var.db, c.req.valid('param').id), 200)
  );
};
