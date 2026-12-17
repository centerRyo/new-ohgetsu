import { and, asc, eq, inArray, notExists, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/sqlite-core';
import type { Db } from '../db/client';
import {
  ingredients,
  menuIngredients,
  menus,
  restaurants,
  type Ingredient,
  type Menu,
} from '../db/schema';
import { HttpError, notFound } from '../lib/http-error';
import { decodeDataUrl, type ImageStore } from '../lib/images';

export type MenuWithIngredients = Menu & { ingredients: Ingredient[] };

/** menus × ingredients の結合結果を、メニューごとにまとめる（並び順は保つ） */
const groupByMenu = (
  rows: { menu: Menu; ingredient: Ingredient | null }[]
): MenuWithIngredients[] => {
  const byId = new Map<string, MenuWithIngredients>();
  for (const { menu, ingredient } of rows) {
    let entry = byId.get(menu.id);
    if (!entry) {
      entry = { ...menu, ingredients: [] };
      byId.set(menu.id, entry);
    }
    if (ingredient) entry.ingredients.push(ingredient);
  }
  return [...byId.values()];
};

const selectMenusWithIngredients = (db: Db) =>
  db
    .select({ menu: menus, ingredient: ingredients })
    .from(menus)
    .leftJoin(menuIngredients, eq(menuIngredients.menuId, menus.id))
    .leftJoin(ingredients, eq(ingredients.id, menuIngredients.ingredientId));

/**
 * 指定したアレルギー情報（ingredients）を1つも含まない、そのお店のメニュー一覧。
 * 1回の SQL で取る（D1 は1つのクエリに渡せる値が100個までなので、
 * メニューの ID を並べて IN で引く形は避ける）。
 */
export const findMenus = async (
  db: Db,
  {
    restaurantId,
    excludeIngredientIds = [],
  }: { restaurantId: string; excludeIngredientIds?: string[] }
) => {
  const excluded = alias(menuIngredients, 'excluded');
  const rows = await selectMenusWithIngredients(db)
    .where(
      and(
        eq(menus.restaurantId, restaurantId),
        excludeIngredientIds.length > 0
          ? notExists(
              db
                .select({ one: sql`1` })
                .from(excluded)
                .where(
                  and(
                    eq(excluded.menuId, menus.id),
                    inArray(excluded.ingredientId, excludeIngredientIds)
                  )
                )
            )
          : undefined
      )
    )
    .orderBy(asc(menus.createdAt), asc(menus.id), asc(ingredients.id));

  return groupByMenu(rows);
};

export const findMenu = async (db: Db, id: string) => {
  const rows = await selectMenusWithIngredients(db)
    .where(eq(menus.id, id))
    .orderBy(asc(ingredients.id));
  const [menu] = groupByMenu(rows);
  if (!menu) throw notFound(`Menu ${id} not found`);
  return menu;
};

/** ID がすべて ingredients にあることを確かめ、その行を返す */
const loadIngredients = async (db: Db, ids: string[], message: string) => {
  const unique = [...new Set(ids)];
  if (unique.length === 0) return [];
  const found = await db
    .select()
    .from(ingredients)
    .where(inArray(ingredients.id, unique));
  if (found.length !== unique.length) {
    const missing = unique.find((id) => !found.some((f) => f.id === id));
    throw notFound(message.replace('{id}', missing ?? ''));
  }
  return found;
};

type CreateMenuInput = {
  restaurantId: string;
  menus: {
    name: string;
    /** data URL（data:image/png;base64,...）。web が base64 にして送ってくる */
    pic?: string;
    note?: string;
    ingredientIds: string[];
  }[];
};

export const createMenus = async (
  db: Db,
  images: ImageStore,
  data: CreateMenuInput
): Promise<MenuWithIngredients[]> => {
  const [restaurant] = await db
    .select({ id: restaurants.id })
    .from(restaurants)
    .where(eq(restaurants.id, data.restaurantId))
    .limit(1);
  if (!restaurant) throw notFound('Restaurant not found');

  const created: MenuWithIngredients[] = [];

  for (const input of data.menus) {
    const linked = await loadIngredients(
      db,
      input.ingredientIds,
      'Ingredient not found'
    );

    let picUrl: string | null = null;
    if (input.pic) {
      try {
        picUrl = await images.upload({
          ...decodeDataUrl(input.pic),
          folder: 'menus',
        });
      } catch (error) {
        throw new HttpError(500, `画像の保存（R2）に失敗しました: ${error}`);
      }
    }

    const id = crypto.randomUUID();
    const insertMenu = db
      .insert(menus)
      .values({
        id,
        name: input.name,
        pic: picUrl,
        note: input.note ?? null,
        restaurantId: restaurant.id,
      })
      .returning();

    // メニューと中間テーブルを1つのバッチ（トランザクション）で書く
    const [[menu]] =
      linked.length > 0
        ? await db.batch([
            insertMenu,
            db
              .insert(menuIngredients)
              .values(linked.map((i) => ({ menuId: id, ingredientId: i.id }))),
          ])
        : [await insertMenu];

    created.push({ ...menu, ingredients: linked });
  }

  return created;
};

type UpdateMenuInput = {
  name: string;
  note?: string;
  ingredientIds: string[];
};

export const updateMenu = async (
  db: Db,
  images: ImageStore,
  id: string,
  data: UpdateMenuInput,
  pic?: File
): Promise<MenuWithIngredients> => {
  const [existing] = await db
    .select()
    .from(menus)
    .where(eq(menus.id, id))
    .limit(1);
  if (!existing) throw notFound('Menu not found');

  const picUrl = pic
    ? await images.upload({
        body: await pic.arrayBuffer(),
        contentType: pic.type || 'application/octet-stream',
        folder: 'menu',
      })
    : existing.pic;

  const linked = await loadIngredients(
    db,
    data.ingredientIds,
    'Ingredient {id} not found'
  );

  const updateStatement = db
    .update(menus)
    .set({
      name: data.name,
      pic: picUrl,
      note: data.note,
      updatedAt: new Date().toISOString(),
    })
    .where(eq(menus.id, id))
    .returning();
  const clearLinks = db
    .delete(menuIngredients)
    .where(eq(menuIngredients.menuId, id));

  const [[menu]] =
    linked.length > 0
      ? await db.batch([
          updateStatement,
          clearLinks,
          db
            .insert(menuIngredients)
            .values(linked.map((i) => ({ menuId: id, ingredientId: i.id }))),
        ])
      : await db.batch([updateStatement, clearLinks]);

  return { ...menu, ingredients: linked };
};

export const removeMenu = async (db: Db, id: string) => {
  const [existing] = await db
    .select({ id: menus.id })
    .from(menus)
    .where(eq(menus.id, id))
    .limit(1);
  if (!existing) throw notFound('Menu not found');

  await db.batch([
    db.delete(menuIngredients).where(eq(menuIngredients.menuId, id)),
    db.delete(menus).where(eq(menus.id, id)),
  ]);
};
