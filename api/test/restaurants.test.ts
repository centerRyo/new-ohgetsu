import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db/client';
import { genres, restaurants } from '../src/db/schema';
import { HttpError } from '../src/lib/http-error';
import {
  createRestaurant,
  findRestaurant,
  findRestaurants,
  updateRestaurant,
} from '../src/services/restaurants';
import { createFakeImageStore, createTestDb } from './helpers/db';

describe('restaurants', () => {
  let db: Db;
  let genreId: string;

  beforeEach(async () => {
    db = await createTestDb();
    [{ id: genreId }] = await db
      .insert(genres)
      .values({ name: 'ジャンル01' })
      .returning();
  });

  const seedRestaurants = async (withDeleted = false) => {
    await db.insert(restaurants).values([
      {
        name: 'キーワードレストラン01キーワード',
        genreId,
        createdAt: '2026-01-01T00:00:00.000Z',
        deletedAt: withDeleted ? '2026-01-02T00:00:00.000Z' : null,
      },
      { name: 'レストラン02', genreId, createdAt: '2026-01-03T00:00:00.000Z' },
    ]);
  };

  describe('findRestaurants', () => {
    it('検索キーワードがない場合、全件を新しい順に取得できる', async () => {
      await seedRestaurants();

      const res = await findRestaurants(db, {});

      expect(res.map((r) => r.name)).toEqual([
        'レストラン02',
        'キーワードレストラン01キーワード',
      ]);
      expect(res[0].genre.name).toBe('ジャンル01');
    });

    it('deletedAt が null でないレストランは取得しない', async () => {
      await seedRestaurants(true);

      const res = await findRestaurants(db, {});

      expect(res.map((r) => r.name)).toEqual(['レストラン02']);
    });

    it('withDeleted なら営業停止中のレストランも取得する', async () => {
      await seedRestaurants(true);

      const res = await findRestaurants(db, { withDeleted: true });

      expect(res).toHaveLength(2);
    });

    it('検索キーワードを含むレストランを取得できる', async () => {
      await seedRestaurants();

      const res = await findRestaurants(db, { searchQuery: 'キーワード' });

      expect(res.map((r) => r.name)).toEqual([
        'キーワードレストラン01キーワード',
      ]);
    });

    it('検索キーワードの % や _ は文字としてそのまま扱う', async () => {
      await seedRestaurants();

      const res = await findRestaurants(db, { searchQuery: '%' });

      expect(res).toHaveLength(0);
    });
  });

  describe('findRestaurant', () => {
    it('指定したIDのレストランをジャンル付きで取得できる', async () => {
      const { store } = createFakeImageStore();
      const created = await createRestaurant(db, store, {
        name: 'test',
        genreId,
        isOpen: true,
      });

      const res = await findRestaurant(db, created.id);

      expect(res.name).toBe('test');
      expect(res.deletedAt).toBeNull();
      expect(res.genre.name).toBe('ジャンル01');
    });

    it('ないIDなら404', async () => {
      await expect(findRestaurant(db, 'missing')).rejects.toMatchObject({
        status: 404,
      });
    });
  });

  describe('createRestaurant / updateRestaurant', () => {
    it('画像があれば保存して URL を記録する', async () => {
      const { store, uploaded } = createFakeImageStore();
      const pic = new File([new Uint8Array([1, 2, 3])], 'a.png', {
        type: 'image/png',
      });

      const created = await createRestaurant(
        db,
        store,
        { name: 'test', genreId, isOpen: true },
        pic
      );

      expect(created.pic).toBe('https://images.test/restaurants/1');
      expect(uploaded).toEqual([
        { folder: 'restaurants', contentType: 'image/png', size: 3 },
      ]);
    });

    it('isOpen が false なら営業停止（deletedAt あり）で作られる', async () => {
      const { store } = createFakeImageStore();

      const created = await createRestaurant(db, store, {
        name: 'test',
        genreId,
        isOpen: false,
      });

      expect(created.deletedAt).not.toBeNull();
    });

    it('更新で画像がなければ元の画像を保つ', async () => {
      const { store } = createFakeImageStore();
      const created = await createRestaurant(
        db,
        store,
        { name: 'test', genreId, isOpen: true },
        new File([new Uint8Array([1])], 'a.png', { type: 'image/png' })
      );

      const updated = await updateRestaurant(db, store, created.id, {
        name: '新しい名前',
        isOpen: true,
      });

      expect(updated.name).toBe('新しい名前');
      expect(updated.pic).toBe(created.pic);
      expect(updated.deletedAt).toBeNull();
    });

    it('ないIDの更新は404', async () => {
      const { store } = createFakeImageStore();

      await expect(
        updateRestaurant(db, store, 'missing', { isOpen: true })
      ).rejects.toBeInstanceOf(HttpError);
    });
  });
});
