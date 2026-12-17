import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db/client';
import { genres, ingredients, menus, restaurants } from '../src/db/schema';
import {
  createMenus,
  findMenu,
  findMenus,
  removeMenu,
  updateMenu,
} from '../src/services/menus';
import { createFakeImageStore, createTestDb } from './helpers/db';

describe('menus', () => {
  let db: Db;
  let restaurantId: string;
  let ingredient1: string;
  let ingredient2: string;
  const images = () => createFakeImageStore().store;

  beforeEach(async () => {
    db = await createTestDb();
    const [genre] = await db
      .insert(genres)
      .values({ name: 'test genre' })
      .returning();
    [{ id: restaurantId }] = await db
      .insert(restaurants)
      .values({ name: 'test restaurant', genreId: genre.id })
      .returning();
    [{ id: ingredient1 }, { id: ingredient2 }] = await db
      .insert(ingredients)
      .values([
        { name: 'ingredient1', pic: 'pic1' },
        { name: 'ingredient2', pic: 'pic2' },
      ])
      .returning();
  });

  describe('findMenus', () => {
    beforeEach(async () => {
      await createMenus(db, images(), {
        restaurantId,
        menus: [
          { name: 'ingredient1を含む', ingredientIds: [ingredient1] },
          {
            name: 'ingredient1、ingredient2を含む',
            ingredientIds: [ingredient1, ingredient2],
          },
          { name: 'ingredient1、ingredient2を含まない', ingredientIds: [] },
        ],
      });
    });

    it('アレルギー情報が入力されるとそのアレルギー情報を含まないメニューを取得する', async () => {
      const data = await findMenus(db, {
        restaurantId,
        excludeIngredientIds: [ingredient1],
      });

      expect(data.map((m) => m.name)).toEqual([
        'ingredient1、ingredient2を含まない',
      ]);
    });

    it('アレルギー情報が複数入力されるとどのアレルギー情報も含まないメニューを取得する', async () => {
      const data = await findMenus(db, {
        restaurantId,
        excludeIngredientIds: [ingredient1, ingredient2],
      });

      expect(data).toHaveLength(1);
      expect(data[0].name).toBe('ingredient1、ingredient2を含まない');
    });

    it('アレルギー情報が入力されないとすべてのメニューを、含むアレルギー情報付きで取得する', async () => {
      const data = await findMenus(db, { restaurantId });

      expect(data).toHaveLength(3);
      const both = data.find(
        (m) => m.name === 'ingredient1、ingredient2を含む'
      );
      expect(both?.ingredients.map((i) => i.name).sort()).toEqual([
        'ingredient1',
        'ingredient2',
      ]);
    });

    it('ほかのお店のメニューは含めない', async () => {
      const data = await findMenus(db, { restaurantId: 'other' });

      expect(data).toHaveLength(0);
    });
  });

  it('メニューが作成でき、画像は menus フォルダに保存される', async () => {
    const { store, uploaded } = createFakeImageStore();

    const data = await createMenus(db, store, {
      restaurantId,
      menus: [
        {
          name: 'カレー',
          pic: 'data:image/png;base64,AQID',
          note: 'メモ',
          ingredientIds: [ingredient1],
        },
      ],
    });

    expect(data[0].name).toBe('カレー');
    expect(data[0].note).toBe('メモ');
    expect(data[0].pic).toBe('https://images.test/menus/1');
    expect(data[0].ingredients.map((i) => i.id)).toEqual([ingredient1]);
    expect(uploaded).toEqual([
      { folder: 'menus', contentType: 'image/png', size: 3 },
    ]);
  });

  it('ないお店にはメニューを作れない（404）', async () => {
    await expect(
      createMenus(db, images(), {
        restaurantId: 'missing',
        menus: [{ name: 'カレー', ingredientIds: [] }],
      })
    ).rejects.toMatchObject({ status: 404 });
  });

  it('ないアレルギー情報を指定すると404で、メニューは作られない', async () => {
    await expect(
      createMenus(db, images(), {
        restaurantId,
        menus: [{ name: 'カレー', ingredientIds: ['missing'] }],
      })
    ).rejects.toMatchObject({ status: 404 });

    expect(await db.select().from(menus)).toHaveLength(0);
  });

  describe('updateMenu', () => {
    it('メニューを更新でき、アレルギー情報を入れ替えられる', async () => {
      const [menu] = await createMenus(db, images(), {
        restaurantId,
        menus: [{ name: 'カレー', ingredientIds: [ingredient1] }],
      });

      const updated = await updateMenu(db, images(), menu.id, {
        name: 'カツカレー',
        ingredientIds: [ingredient2],
      });

      expect(updated.name).toBe('カツカレー');
      const reloaded = await findMenu(db, menu.id);
      expect(reloaded.ingredients.map((i) => i.id)).toEqual([ingredient2]);
    });

    it('アレルギー情報を空にできる', async () => {
      const [menu] = await createMenus(db, images(), {
        restaurantId,
        menus: [{ name: 'カレー', ingredientIds: [ingredient1] }],
      });

      await updateMenu(db, images(), menu.id, {
        name: 'カレー',
        ingredientIds: [],
      });

      expect((await findMenu(db, menu.id)).ingredients).toEqual([]);
    });
  });

  it('メニューを削除でき、中間テーブルの行も消える', async () => {
    const [menu] = await createMenus(db, images(), {
      restaurantId,
      menus: [{ name: 'カレー', ingredientIds: [ingredient1, ingredient2] }],
    });

    await removeMenu(db, menu.id);

    await expect(findMenu(db, menu.id)).rejects.toMatchObject({ status: 404 });
  });
});
