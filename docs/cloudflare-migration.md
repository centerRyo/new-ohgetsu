# Cloudflare への移行：手作業の手順

本番を、さくらのクラウドから Cloudflare（Xtimmune のアカウント）に移すときに、人が画面やコマンドで行う作業をまとめたものです。全体の計画と、各段階で何を作るかは PR の説明にあります。

| 段階 | 誰が | 本番への影響 |
| --- | --- | --- |
| A. ドメインを Cloudflare に移す | 人 | 中身はさくらのまま。メールも今までどおり。ただし、切り替えた直後は、Cloudflare の証明書が発行されるまで https がエラーになることがある（A-5）。www.ohgetsu.com がサイトに転送されるようになる |
| B. D1・R2・Access を作る | 人 | `/admin` の手前に Access のログインが増える（Basic 認証もそのまま残る） |
| C. 手元で動きを確かめる | 人 | なし |
| D. データの移行と切り替え | 人と Claude | 切り替えの数時間だけ止める（別の PR で手順を足す） |

---

## A. ドメインを Cloudflare に移す

ここでは見た目も中身も変わりません。DNS と TLS の窓口が Cloudflare になるだけで、通信は今までどおりさくらの VM に届きます。

### A-1. Gandi の今の DNS レコードを控える

1. Gandi にログイン → **Domain** → `ohgetsu.com` → **DNS Records**
2. 「テキストで表示（Text mode）」に切り替え、全部をコピーして手元に保存する

2026-12-02 時点のレコードと、Cloudflare での扱いは次のとおりです。

| 名前 | 種類 | 中身 | 何のためか | Cloudflare での扱い |
| --- | --- | --- | --- | --- |
| `ohgetsu.com` | A | `163.43.158.95` | さくらの VM（サイト） | 写す。**Proxied（オレンジの雲）** |
| `ohgetsu.com` | MX ×2 | `spool.mail.gandi.net`（10）・`fb.mail.gandi.net`（50） | Gandi のメールの受信 | 写す。DNS only |
| `ohgetsu.com` | TXT | `v=spf1 include:_mailcust.gandi.net ?all` | SPF（なりすまし対策） | 写す |
| `_dmarc` | TXT | `v=DMARC1; p=none; pct=100;` | DMARC | 写す |
| `gm1`〜`gm3._domainkey` | CNAME | `gm1`〜`gm3.gandimail.net` | DKIM（メールの署名） | 写す。**DNS only（灰色の雲）** |
| `_imaps._tcp` など SRV ×5 | SRV | `mail.gandi.net` など | メールソフトの自動設定 | 写す（`.` が宛先の 2 つは、取り込めなければ省いてよい） |
| `webmail` | CNAME | `webmail.gandi.net` | Gandi の Web メール | 写す。DNS only |
| `_4972…`・`_5a9f…` | CNAME | `….sectigo.com` | 証明書の発行元（Sectigo）がドメインを確かめるためのもの。今は使われていない可能性が高い | 写す。DNS only（消すと何かの証明書の更新が止まるおそれがあるので、念のため残す） |
| `www` | CNAME | `webredir.vip.gandi.net` | Gandi の転送。**今は Gandi の「駐車中」ページが出ていて、サイトに届いていない**（https はつながらない） | 写さない。A-7 で `ohgetsu.com` への転送に作り直す |
| `api` | A | `163.43.158.95` | 使われていない。https では証明書が合わずエラーになり、リポジトリにも参照がない | **写さない**（消す）。残すと Cloudflare を通らないさくらの IP が見え、Access などを迂回されうる |

> **メールのレコードは、使っているかどうかにかかわらず写してください。** Gandi のメールボックスや転送を使っていると、写し忘れたままネームサーバーを変えた時点でメールが届かなくなります。使っていなくても、写しておけば害はありません。使っていないと確かめられたら、移行が終わった後で消せます（Gandi → **Email** でメールボックスと転送の有無を確かめられます）。

### A-2. Gandi で DNSSEC が有効なら、先に無効にする

**Domain** → `ohgetsu.com` → **DNSSEC** を開き、鍵が登録されていれば削除します。
有効なままネームサーバーを変えると、名前が引けなくなり、サイトにもメールにも届かなくなります。無効にした後、念のため数時間あけてから A-5 に進むのが安全です。

### A-3. Cloudflare に ohgetsu.com を追加する

1. Cloudflare のダッシュボードに、xt-site-l022 と同じ **Xtimmune のアカウント**でログインする（右上のアカウントの切り替えで確かめる）
2. **Add a domain**（ドメインを追加）→ `ohgetsu.com` を入力 → DNS レコードの自動読み込み（Quick scan）を選ぶ
3. プランは **Free** を選ぶ
4. 画面に出る **2つのネームサーバー**（`xxx.ns.cloudflare.com`）を控える（まだ Gandi では変えない）

### A-4. レコードを A-1 の表に合わせ、TLS を設定する（ネームサーバーを変える前に）

1. **DNS** → **Records** を開き、A-1 の表と 1 行ずつ見比べる
   - 足りないものは **Add record** で足す。自動読み込みは、`_domainkey` や SRV を取りこぼすことがある
   - `api` と `www` が読み込まれていたら、**削除**する（`www` は A-7 で作り直す）
   - `ohgetsu.com` の A レコードだけを **Proxied**、ほかはすべて **DNS only** にする。MX と DKIM をオレンジにすると、メールが届かなくなる
   - Add record の既定は **A・Proxied** になっている。CNAME を足すときは、Type を変え、Proxy status のスイッチを切ってから保存する
   - Proxied の行に ⚠（This hostname is not covered by a certificate）が出るのは、この時点では正常。Cloudflare の証明書は、ドメインが Active になってから発行される
2. **SSL/TLS** → **Overview** で、暗号化のモードを **Full (strict)** にする
   - さくらの VM にある Let's Encrypt の証明書がそのまま使われる
   - Flexible にすると、さくらへの通信が暗号化されず、リダイレクトが繰り返されることもあるので、選ばない

### A-5. Gandi でネームサーバーを変える

Cloudflare の無料の証明書は、ドメインが Active になってから発行されます。そのため、Active になってから証明書ができるまでの間（たいていは数分〜十数分。上限は保証されていない）、`https://ohgetsu.com` がエラーになることがあります。**アクセスの少ない時間帯に行ってください。**

1. Gandi → **Domain** → `ohgetsu.com` → **Nameservers**
2. 「外部（External）」を選び、A-3 で控えた 2つを入れて保存する

### A-6. 切り替わったことを確かめる

Cloudflare の画面でドメインが **Active** になるまで待ちます（数分〜最大 24 時間）。次に **SSL/TLS** → **Edge Certificates** を開き、`ohgetsu.com, *.ohgetsu.com` の証明書が **Active** になるまで待ちます。その後、手元で次を実行します。

```sh
dig NS ohgetsu.com +short                          # *.ns.cloudflare.com が2つ出る
curl -sI https://ohgetsu.com | grep -i '^server'   # server: cloudflare
dig MX ohgetsu.com +short                          # spool.mail.gandi.net と fb.mail.gandi.net が出る
dig TXT gm1._domainkey.ohgetsu.com +short          # 何か出る（CNAME の先の値）
dig A api.ohgetsu.com +short                       # 何も出ない
```

ブラウザでトップページ、検索、店のページ、`/admin`（Basic 認証）が今までどおり動くことを確かめます。
Gandi のメールを使っている場合は、外のアドレスとの間で 1 通ずつ送受信して確かめます。

### A-7. www.ohgetsu.com を ohgetsu.com に転送する

今は `www.ohgetsu.com` を開くと Gandi の「駐車中」ページが出ます。Cloudflare で、サイトへの転送に直します。

1. **DNS** → **Records** → **Add record**：種類 `CNAME`、名前 `www`、中身 `ohgetsu.com`、**Proxied**
2. **Rules** → **Redirect Rules** → **Create rule**
   - 名前：`www を ohgetsu.com へ`
   - 条件：**Hostname** が `www.ohgetsu.com` と等しい
   - 転送先：**Dynamic**、式 `concat("https://ohgetsu.com", http.request.uri.path)`、ステータス **301**、**Preserve query string** にチェック

確かめる：

```sh
curl -sI https://www.ohgetsu.com/restaurants | grep -iE '^(HTTP|location)'
# HTTP/2 301 と location: https://ohgetsu.com/restaurants が出る
```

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

途中で 2 つ質問されます。どちらも **no** と答えてください。
- 設定ファイルに書き足すか（Would you like Wrangler to add it on your behalf?）：`api/wrangler.jsonc` にはもう書いてあります。yes にすると、同じ設定が別の名前でもう 1 つ増え、ファイル全体の書式も変わってしまいます
- 手元での開発に本番の資源を使うか（connect to the remote resource）：手元では、wrangler が作る手元の D1 と R2 を使います

R2 のバケットを作るとき（B-3）も、同じ質問に同じように答えます。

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
2. **Integrations** → **Identity providers** に **One-time PIN** があることを確かめる（登録したメールアドレスに届くコードでログインする方式）。無ければ **Add an identity provider** → **One-time PIN** → **Add** で足す
   - ログインの方式は、会社の Zero Trust 全体で共通です。**足すだけにして、既にある方式は消したり変えたりしない**（ほかのアプリのログインに響く）
   - 足しても、それだけで誰かが管理画面に入れるようにはならない。入れる人は 3 の Policy で絞る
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

---

## D. データを移す（練習は何度でもやり直せる）

### D-1. さくらの Postgres から dump を取る

dump は**リポジトリの外**に置きます（コミットしない）。DB のユーザー名はコンテナの環境変数から取るので、調べなくて構いません。

```sh
mkdir -p ~/Desktop/ohgetsu-migration
ssh <user>@163.43.158.95 'docker exec ohgetsu-db sh -c '\''pg_dump -U "$POSTGRES_USER" --data-only --column-inserts ohgetsu'\''' > ~/Desktop/ohgetsu-migration/dump-$(date +%Y%m%d).sql
```

### D-2. D1 用の SQL に変えて、手元の D1 で確かめる

```sh
cd api
node scripts/convert-pg-dump.mjs ~/Desktop/ohgetsu-migration/dump-YYYYMMDD.sql ~/Desktop/ohgetsu-migration/d1-YYYYMMDD.sql
npx wrangler d1 execute ohgetsu --local --file=$HOME/Desktop/ohgetsu-migration/d1-YYYYMMDD.sql
```

- 変換では、日時を ISO 8601（末尾 Z）にし、`_ingredientsTomenus` を `menu_ingredients` にし、画像の URL を `https://images.ohgetsu.com/` に書き換えます。知らないテーブル・想定外の画像 URL・参照先の無い行があれば、止まります
- 先に全部の行を消してから入れるので、何度流しても同じ結果になります
- 手元の API（`npm run dev`）と本番の API の応答を比べ、店・メニュー・食材・ジャンルが一致することを確かめます（食材の並び順だけは違ってよい。もともと順番を決めていない）

本番の D1 に入れる（`--remote`）のは、切り替えのとき（管理画面での更新を止めた後に取った dump で）だけです。

### D-3. 画像を R2 に移す

画像は数枚しかないので、rclone は使わず、公開されている URL から取ってきて同じキーで R2 に入れます。dump に出てくる URL だけを移すので、使われていない画像は移しません。

```sh
cd api
D=~/Desktop/ohgetsu-migration; mkdir -p $D/images
grep -o "https://s3.isk01.sakurastorage.jp/ohgetsu/[^']*" $D/dump-YYYYMMDD.sql | sort -u | while read -r u; do
  key=${u#https://s3.isk01.sakurastorage.jp/ohgetsu/}
  f="$D/images/$(echo "$key" | tr '/$' '__')"
  curl -sf -o "$f" "$u" && npx wrangler r2 object put "ohgetsu-images/$key" --remote --file="$f" --content-type="$(file -b --mime-type "$f")"
done
```

入れた後、`https://images.ohgetsu.com/<key>` がそれぞれ 200 を返し、元の画像と同じ中身であることを確かめます。同じキーで上書きするだけなので、切り替えのときにもう一度流して構いません（それまでに増えた画像も入る）。
