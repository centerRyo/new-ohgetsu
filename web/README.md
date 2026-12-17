# web

ohgetsu の画面。Cloudflare Workers で動かす（Next.js を OpenNext で載せる）。

## Stack

- TypeScript v6
- Next.js v16（`@opennextjs/cloudflare`）
- React v19
- Chakra UI v3
- SWR（API はすべてブラウザから呼ぶ）

## Structure of this directory

```
src
├── app         # ページ（App Router）。/admin は Cloudflare Access で守る
├── features    # ページごとの画面の部品
├── components  # 複数のページで使う部品
├── content     # ブログの記事（Markdown。ビルド時に静的なページにする）
├── lib         # API の型付きクライアント・パス（pathpida）など
└── types       # API の型（generated は自動生成。手で直さない）
```

## よく使うコマンド

| コマンド | すること |
| --- | --- |
| `npm run dev` | 手元で動かす（http://localhost:3000）。API は `api/` を `npm run dev` で起動しておく |
| `npm test` / `npm run types-check` / `npm run lint` | テスト・型・lint の確認 |
| `npm run generate-types` | API を起動した状態で、API の型（`src/types/generated`）を作り直す |
| `npm run preview` | Workers と同じ形でビルドして、手元で動かす |

本番へのデプロイは、main に push すると GitHub Actions が行う。
