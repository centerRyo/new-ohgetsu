# Cloudflare への移行：手作業の手順

本番を、さくらのクラウドから Cloudflare（Xtimmune のアカウント）に移すときに、人が画面やコマンドで行う作業をまとめたものです。全体の計画と、各段階で何を作るかは PR の説明にあります。

| 段階 | 誰が | 本番への影響 |
| --- | --- | --- |
| A. ドメインを Cloudflare に移す | 人 | なし（中身はさくらのまま） |
| B. D1・R2・Access を作る | 人 | `/admin` の手前に Access のログインが増える（Basic 認証もそのまま残る） |
| C. 手元で動きを確かめる | 人 | なし |
| D. データの移行と切り替え | 人と Claude | 切り替えの数時間だけ止める（別の PR で手順を足す） |

---

## A. ドメインを Cloudflare に移す

ここでは見た目も中身も変わりません。DNS と TLS の窓口が Cloudflare になるだけで、通信は今までどおりさくらの VM に届きます。

### A-1. Gandi の今の DNS レコードを控える

1. Gandi にログイン → **Domain** → `ohgetsu.com` → **DNS Records**
2. 「テキストで表示（Text mode）」に切り替え、全部をコピーして手元に保存する
3. `ohgetsu.com` の **A レコードの IP アドレス**（さくらの VM）を控える。Cloudflare に正しく取り込まれたかを確かめるのに使う

> メールなど Web 以外のレコードは無いと伺っています。もし MX・TXT が見つかったら、A-3 で Cloudflare にも同じものがあるかを確かめてください。

### A-2. Gandi で DNSSEC が有効なら、先に無効にする

**Domain** → `ohgetsu.com` → **DNSSEC** を開き、鍵が登録されていれば削除します。
有効なままネームサーバーを変えると、名前が引けなくなり、サイトに届かなくなります。無効にした後、念のため数時間あけてから A-4 に進むのが安全です。

### A-3. Cloudflare に ohgetsu.com を追加する

1. Cloudflare のダッシュボードに、xt-site-l022 と同じ **Xtimmune のアカウント**でログインする（右上のアカウントの切り替えで確かめる）
2. **Add a domain**（ドメインを追加）→ `ohgetsu.com` を入力 → DNS レコードの自動読み込み（Quick scan）を選ぶ
3. プランは **Free** を選ぶ
4. 読み込まれたレコードを確かめる
   - `ohgetsu.com` の A レコードが、A-1 で控えた IP になっていること
   - **Proxy status がオレンジの雲（Proxied）**になっていること。灰色なら、クリックしてオレンジにする
5. 画面に出る **2つのネームサーバー**（`xxx.ns.cloudflare.com`）を控える

### A-4. Gandi でネームサーバーを変える

1. Gandi → **Domain** → `ohgetsu.com` → **Nameservers**
2. 「外部（External）」を選び、A-3 で控えた 2つを入れて保存する

### A-5. TLS の設定を確かめる

Cloudflare → `ohgetsu.com` → **SSL/TLS** → **Overview** で、暗号化のモードを **Full (strict)** にします。
さくらの VM にある Let's Encrypt の証明書がそのまま使われます。Flexible にすると、さくらへの通信が暗号化されず、リダイレクトが繰り返されることもあるので、選ばないでください。

### A-6. 切り替わったことを確かめる

Cloudflare の画面でドメインが **Active** になるまで待ちます（数分〜最大 24 時間）。その後、手元で次を実行します。

```sh
dig NS ohgetsu.com +short          # *.ns.cloudflare.com が2つ出る
curl -sI https://ohgetsu.com | grep -i '^server'   # server: cloudflare
```

ブラウザでトップページ、検索、店のページ、`/admin`（Basic 認証）が今までどおり動くことを確かめます。

---

## B. D1・R2・Access を作る

A が Active になってから行います。コマンドはすべてリポジトリの `api/` で実行します。

### B-1. wrangler でログインする

```sh
cd api
npm ci
npx wrangler login       # ブラウザが開くので、Xtimmune のアカウントで許可する
npx wrangler whoami      # Xtimmune のアカウントが出ることを確かめる。Account ID を控える
```

アカウントが複数出る場合は、以降のコマンドの前に `export CLOUDFLARE_ACCOUNT_ID=<Xtimmune の Account ID>` を実行してください（違うアカウントに作ってしまうのを防ぐため）。

### B-2. D1（データベース）を作る

```sh
npx wrangler d1 create ohgetsu --location apac
```

表示された `database_id` を控えます。そのうえで、テーブルを作ります（中身は空のままです。本番のデータは D で移します）。

```sh
# database_id を api/wrangler.jsonc に入れてから実行する（B-5）
npx wrangler d1 migrations apply ohgetsu --remote
```

### B-3. R2（画像の置き場所）を作る

1. ダッシュボード → **R2 Object Storage** を開く。初めて使うときは利用の開始を求められる。無料枠の範囲でも、**支払い方法の登録を求められることがあります**（10GB までは無料です）
2. バケットを作る

   ```sh
   npx wrangler r2 bucket create ohgetsu-images --location apac
   ```

3. 画像を配信するドメイン `images.ohgetsu.com` をバケットに付ける。ダッシュボード → **R2** → `ohgetsu-images` → **Settings** → **Custom Domains** → **Add** → `images.ohgetsu.com` を入れる
   （コマンドの場合は `npx wrangler r2 bucket domain add ohgetsu-images --domain images.ohgetsu.com --zone-id <ohgetsu.com の Zone ID> --min-tls 1.2`。Zone ID はドメインの Overview の右下にあります）
4. **r2.dev の公開 URL は有効にしない**でください（キャッシュが効かず、レート制限もあるため）

確かめる：何か 1 枚上げて、ブラウザで開けることを確かめ、確かめ終わったら消します。

```sh
npx wrangler r2 object put ohgetsu-images/test.png --file ../web/public/images/ingredients/egg.png --content-type image/png --remote
# https://images.ohgetsu.com/test.png がブラウザで見えること
npx wrangler r2 object delete ohgetsu-images/test.png --remote
```

### B-4. Cloudflare Access で管理画面を守る

1. ダッシュボード → **Zero Trust** を開く。初めてのときは、
   - チーム名を決める（例：`xtimmune`）。ログイン画面の URL `xtimmune.cloudflareaccess.com` になる。**このチームのドメインを控える**
   - プランは **Free**（50 人まで無料）を選ぶ
2. **Settings** → **Authentication** → **Login methods** で **One-time PIN** が有効になっていることを確かめる（登録したメールアドレスに届くコードでログインする方式）
3. **Access** → **Applications** → **Add an application** → **Self-hosted**
   - Application name：`ohgetsu admin`
   - Session duration：`24 hours`
   - 守る場所（Public hostname / Destinations）を **2つ**登録する
     - `ohgetsu.com` ／ パス `admin`
     - `ohgetsu.com` ／ パス `api/admin`
   - Policy：名前 `ohgetsu admin`、Action **Allow**、Include → **Emails** → 自分のメールアドレス**だけ**
4. 作ったアプリケーションの **Overview** で、**Application Audience (AUD) Tag** を控える

確かめる：ブラウザで `https://ohgetsu.com/admin/restaurants` を開くと、Cloudflare のログイン画面が出ます。コードでログインした後、今までの Basic 認証が出て、管理画面が使えます。Basic 認証は、切り替えの日に外します。

> 注意：今のさくらの API（`/api/restaurants` への POST など）は、まだ誰でも書き込める状態のままです。これは切り替えで新しい API（`/api/admin/*`）に移ると直ります。

### B-5. 控えた値を Claude に渡す（または自分で書く）

次の 3 つは秘密の値ではないので、`api/wrangler.jsonc` に書いてコミットします。

| 項目 | 例 | 書く場所 |
| --- | --- | --- |
| D1 の `database_id` | `xxxxxxxx-xxxx-...` | `d1_databases[0].database_id` |
| Access のチームのドメイン | `xtimmune.cloudflareaccess.com` | `vars.ACCESS_TEAM_DOMAIN` |
| Access の AUD | 64 文字の英数字 | `vars.ACCESS_AUD` |

### B-6. GitHub Actions からデプロイするための API トークン（切り替えの前までに）

1. ダッシュボード → 右上のアイコン → **My Profile** → **API Tokens** → **Create Token**
2. テンプレート **Edit Cloudflare Workers** を選び、権限に **Account → D1 → Edit** を足す
   - Account Resources：Xtimmune のアカウントだけ
   - Zone Resources：`ohgetsu.com` だけ
3. 作ったトークンを、GitHub のリポジトリ → **Settings** → **Secrets and variables** → **Actions** に登録する
   - `CLOUDFLARE_API_TOKEN`：作ったトークン
   - `CLOUDFLARE_ACCOUNT_ID`：B-1 で控えた Account ID

---

## C. 手元で動きを確かめる

新しい API と web を手元でつないで、管理画面を一通り触ります。特に **PDF の取り込みは、文字の取り出しをブラウザに移した**ので、実際のアレルゲン表 PDF で確かめてください（自動テストには実物の PDF を入れていません）。

```sh
# 1つめのターミナル：API（http://localhost:8888/api）
cd api
npm ci
cp .dev.vars.example .dev.vars      # 手元でだけ Access の確認を省く
npm run db:setup:local              # 手元の D1 にテーブルと初期データを入れる
npm run dev

# 2つめのターミナル：web（http://localhost:3000）
cd web
npm ci
npm run dev
```

`web/.env.local` の `NEXT_PUBLIC_BACKEND_URL` は、**`http://localhost:8888/api`** に書き換えてください（NestJS のときは `http://localhost:8888` でした。新しい API は `/api` の下にあります）。ほかの行はそのままで構いません。

確かめること：

- [ ] `/admin/restaurants` で店を作れる（画像あり・なし）。営業停止にした店も一覧に出る
- [ ] 店を編集できる。画像を変えずに保存しても、画像が残る
- [ ] メニューを作れる・編集できる・削除できる。アレルギー情報の付け外しが反映される
- [ ] PDF の取り込み：実際のアレルゲン表 PDF を読み込み、メニューの候補が今の本番と同じように出る
- [ ] 公開の画面で、アレルギー情報で絞り込んだ検索ができる

気づいたことがあれば、画面とその時の操作を教えてください。
