import { index, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core';

/**
 * Postgres（Prisma）のスキーマを D1（SQLite）に移したもの。
 * 列名は Prisma と同じにして、データの移行を単純にしている。
 * - uuid は TEXT
 * - 日時は ISO 8601 の文字列（UTC。例: 2026-12-02T05:00:00.000Z）
 */

const id = () =>
  text('id')
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID());

const now = () => new Date().toISOString();

export const genres = sqliteTable('genres', {
  id: id(),
  name: text('name').notNull(),
});

export const ingredients = sqliteTable('ingredients', {
  id: id(),
  name: text('name').notNull(),
  pic: text('pic').notNull(),
});

export const restaurants = sqliteTable(
  'restaurants',
  {
    id: id(),
    name: text('name').notNull(),
    pic: text('pic'),
    genreId: text('genreId')
      .notNull()
      .references(() => genres.id),
    createdAt: text('createdAt').notNull().$defaultFn(now),
    updatedAt: text('updatedAt').notNull().$defaultFn(now),
    deletedAt: text('deletedAt'),
  },
  (t) => [index('restaurants_createdAt_idx').on(t.createdAt)]
);

export const menus = sqliteTable(
  'menus',
  {
    id: id(),
    name: text('name').notNull(),
    pic: text('pic'),
    restaurantId: text('restaurantId')
      .notNull()
      .references(() => restaurants.id),
    note: text('note'),
    createdAt: text('createdAt').notNull().$defaultFn(now),
    updatedAt: text('updatedAt').notNull().$defaultFn(now),
  },
  (t) => [index('menus_restaurantId_idx').on(t.restaurantId)]
);

/**
 * メニューとアレルギー情報（ingredients）の中間テーブル。
 * Prisma の暗黙の多対多（_ingredientsTomenus の A=ingredientId, B=menuId）を明示したもの。
 */
export const menuIngredients = sqliteTable(
  'menu_ingredients',
  {
    menuId: text('menuId')
      .notNull()
      .references(() => menus.id, { onDelete: 'cascade' }),
    ingredientId: text('ingredientId')
      .notNull()
      .references(() => ingredients.id, { onDelete: 'cascade' }),
  },
  (t) => [
    primaryKey({ columns: [t.menuId, t.ingredientId] }),
    index('menu_ingredients_ingredientId_idx').on(t.ingredientId),
  ]
);

export type Genre = typeof genres.$inferSelect;
export type Ingredient = typeof ingredients.$inferSelect;
export type Restaurant = typeof restaurants.$inferSelect;
export type Menu = typeof menus.$inferSelect;
