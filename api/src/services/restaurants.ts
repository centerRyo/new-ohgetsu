import { and, desc, eq, isNull, sql } from 'drizzle-orm';
import type { Db } from '../db/client';
import { genres, restaurants } from '../db/schema';
import { notFound } from '../lib/http-error';
import type { ImageStore } from '../lib/images';

const withGenre = (db: Db) =>
  db
    .select({ restaurant: restaurants, genre: genres })
    .from(restaurants)
    .innerJoin(genres, eq(restaurants.genreId, genres.id));

/**
 * レストラン一覧。検索キーワードがあれば名前の部分一致で絞る。
 * instr を使うのは、Postgres（Prisma の contains）と同じく大文字と小文字を区別し、
 * % や _ を特別扱いしないため。
 */
export const findRestaurants = async (
  db: Db,
  { searchQuery, withDeleted }: { searchQuery?: string; withDeleted?: boolean }
) => {
  const rows = await withGenre(db)
    .where(
      and(
        withDeleted ? undefined : isNull(restaurants.deletedAt),
        searchQuery
          ? sql`instr(${restaurants.name}, ${searchQuery}) > 0`
          : undefined
      )
    )
    .orderBy(desc(restaurants.createdAt));

  return rows.map(({ restaurant, genre }) => ({ ...restaurant, genre }));
};

export const findRestaurant = async (db: Db, id: string) => {
  const [row] = await withGenre(db).where(eq(restaurants.id, id)).limit(1);
  if (!row) throw notFound('Restaurant not found');
  return { ...row.restaurant, genre: row.genre };
};

type RestaurantInput = {
  name?: string;
  genreId?: string;
  /** 営業中かどうか。false（または未指定）なら営業停止として deletedAt を入れる */
  isOpen?: boolean;
};

const uploadPic = async (images: ImageStore, pic: File | undefined) =>
  pic
    ? images.upload({
        body: await pic.arrayBuffer(),
        contentType: pic.type || 'application/octet-stream',
        folder: 'restaurants',
      })
    : undefined;

export const createRestaurant = async (
  db: Db,
  images: ImageStore,
  data: Required<Pick<RestaurantInput, 'name' | 'genreId'>> & RestaurantInput,
  pic?: File
) => {
  const picUrl = (await uploadPic(images, pic)) ?? null;
  const [created] = await db
    .insert(restaurants)
    .values({
      name: data.name,
      genreId: data.genreId,
      pic: picUrl,
      deletedAt: data.isOpen ? null : new Date().toISOString(),
    })
    .returning();
  return created;
};

export const updateRestaurant = async (
  db: Db,
  images: ImageStore,
  id: string,
  data: RestaurantInput,
  pic?: File
) => {
  const [existing] = await db
    .select()
    .from(restaurants)
    .where(eq(restaurants.id, id))
    .limit(1);
  if (!existing) throw notFound('Restaurant not found');

  const picUrl = (await uploadPic(images, pic)) ?? existing.pic;
  const now = new Date().toISOString();

  const [updated] = await db
    .update(restaurants)
    .set({
      name: data.name,
      genreId: data.genreId,
      pic: picUrl,
      // NestJS のときと同じく、isOpen が来なければ営業停止にする
      deletedAt: data.isOpen ? null : now,
      updatedAt: now,
    })
    .where(eq(restaurants.id, id))
    .returning();
  return updated;
};
