import { beforeEach, describe, expect, it } from 'vitest';
import type { Db } from '../src/db/client';
import { genres, ingredients } from '../src/db/schema';
import { findAllGenres, findAllIngredients } from '../src/services/master';
import { createTestDb } from './helpers/db';

describe('master', () => {
  let db: Db;

  beforeEach(async () => {
    db = await createTestDb();
  });

  it('全てのジャンルを取得できる', async () => {
    await db.insert(genres).values([{ name: '和食' }, { name: '中華' }]);

    const res = await findAllGenres(db);

    expect(res.map((g) => g.name)).toEqual(
      expect.arrayContaining(['和食', '中華'])
    );
  });

  it('全ての原材料を取得できる', async () => {
    await db.insert(ingredients).values([
      { name: '卵', pic: '/images/ingredients/egg.png' },
      { name: '乳', pic: '/images/ingredients/milk.png' },
    ]);

    const res = await findAllIngredients(db);

    expect(res).toHaveLength(2);
  });
});
