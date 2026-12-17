# api

ohgetsu の API。Cloudflare Workers で動かす（Hono・Drizzle・D1・R2）。
さくらのクラウドで動かしていた NestJS の API（`server/`。今は消した）を置き換えたもので、URL は同じ `/api/*`。

| パス | 誰が使えるか |
| --- | --- |
| `/api/genres`・`/api/ingredients`・`/api/restaurants`・`/api/menus` など（GET） | 誰でも |
| `/api/admin/*`（書き込みと、営業停止中の店の一覧） | Cloudflare Access でログインした人だけ |
| `/api/api-json` | OpenAPI。web の型付きクライアントはここから作る |

## 手元で動かす

```sh
npm ci
cp .dev.vars.example .dev.vars   # 手元でだけ Access の確認を省き、画像を Worker から返す
npm run db:setup:local           # 手元の D1 にテーブルと初期データを入れる
npm run dev                      # http://localhost:8888/api
```

## よく使うコマンド

| コマンド | すること |
| --- | --- |
| `npm test` | テスト（メモリ上の SQLite に、本番と同じ migration を流して行う） |
| `npm run types-check` / `npm run lint` / `npm run format:check` | 型・lint・整形の確認 |
| `npm run db:generate` | `src/db/schema.ts` を変えた後に、migration（`drizzle/`）を作る |
| `npx wrangler d1 migrations apply ohgetsu --remote` | 本番の D1 に migration を流す |

API の形（`src/schemas.ts`・`src/routes/`）を変えたら、API を起動した状態で `web/` の `npm run generate-types` を実行し、web の型付きクライアントを作り直す。

## 決めていること

- 日時は ISO 8601 の文字列（UTC）で保存する。ID は UUID の文字列
- 画像は R2 に `<folder>/<ms>-<乱数>` のキーで保存し、DB には `https://images.ohgetsu.com/<key>` を入れる
- エラーは NestJS と同じ形（`statusCode`・`message`・`error`）で返す
- `/api/admin/*` は、Cloudflare Access の手前の守りに加えて、Worker でも Access の JWT を確かめる。設定が欠けていれば通さない
