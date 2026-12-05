import type { Db } from './db/client';
import type { ImageStore } from './lib/images';

export type Bindings = Env & {
  /**
   * 手元の開発でだけ "true" にする（.dev.vars に書く）。
   * Access の確認を省き、R2 の画像を Worker から返す。
   * localhost へのリクエストでなければ無視する。
   */
  LOCAL_DEV?: string;
};

export type AppEnv = {
  Bindings: Bindings;
  Variables: { db: Db; images: ImageStore };
};
