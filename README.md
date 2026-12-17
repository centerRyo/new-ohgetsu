# ohgetsu

ohgetsu(オオゲツ)はアレルギーを持つ人たちがレストランに行く前に自分の食べれるメニューがあるかを検索できるサービスになります。

https://ohgetsu.com/

# 構成

Cloudflare の上で動かしています。main に push すると、GitHub Actions（`.github/workflows/deploy.yml`）がテストを通したうえでデプロイします。

```
ohgetsu.com/*      → Worker「ohgetsu-web」（web/。Next.js を OpenNext で動かす）
ohgetsu.com/api/*  → Worker「ohgetsu-api」（api/。Hono・Drizzle）
                       ├─ D1「ohgetsu」         データベース
                       └─ R2「ohgetsu-images」  画像（images.ohgetsu.com で配信）
/admin・/api/admin/* → Cloudflare Access でログインした人だけ
```

さくらのクラウドから移した経緯と手順は [docs/cloudflare-migration.md](docs/cloudflare-migration.md) にあります。

# 手元で動かす

Node.js 24 を使います。Docker はいりません（データベースは wrangler が手元で動かす D1 を使う）。

## API

```sh
cd api
npm ci
cp .dev.vars.example .dev.vars
npm run db:setup:local   # 手元の D1 にテーブルと初期データを入れる
npm run dev              # http://localhost:8888/api
```

## web

```sh
cd web
npm ci
cp .env .env.local       # NEXT_PUBLIC_BACKEND_URL=http://localhost:8888/api にする
npm run dev              # http://localhost:3000
```

# ディレクトリ

```
/new-ohgetsu
├── api   # バックエンド（Cloudflare Workers）
├── web   # フロントエンド（Cloudflare Workers）
└── docs  # 調査・移行の記録
```

詳しくは [api の README](/api/README.md) と [web の README](/web/README.md) を参照。
