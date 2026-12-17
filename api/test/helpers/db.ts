import { createClient } from '@libsql/client';
import { drizzle } from 'drizzle-orm/libsql';
import { migrate } from 'drizzle-orm/libsql/migrator';
import path from 'node:path';
import type { Db } from '../../src/db/client';
import * as schema from '../../src/db/schema';
import type { ImageStore } from '../../src/lib/images';

/**
 * テスト用の DB。メモリ上の SQLite に、本番の D1 と同じ migration を流す。
 * D1 と libsql の Drizzle は同じ SQLite 方言・同じ非同期 API（batch を含む）なので、
 * サービスには D1 の型のまま渡す。
 */
export const createTestDb = async (): Promise<Db> => {
  const client = createClient({ url: ':memory:' });
  // D1 と同じく外部キー制約を有効にする
  await client.execute('PRAGMA foreign_keys = ON');
  const db = drizzle(client, { schema });
  await migrate(db, {
    migrationsFolder: path.resolve(__dirname, '../../drizzle'),
  });
  return db as unknown as Db;
};

/** アップロードされた画像を覚えておく、テスト用の保存先 */
export const createFakeImageStore = () => {
  const uploaded: { folder: string; contentType: string; size: number }[] = [];
  const store: ImageStore = {
    async upload({ body, contentType, folder }) {
      uploaded.push({ folder, contentType, size: body.byteLength });
      return `https://images.test/${folder}/${uploaded.length}`;
    },
  };
  return { store, uploaded };
};
