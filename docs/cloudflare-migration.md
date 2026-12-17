# Cloudflare への移行：手作業の手順

本番を、さくらのクラウドから Cloudflare（Xtimmune のアカウント）に移すときに、人が画面やコマンドで行う作業をまとめたものです。全体の計画と、各段階で何を作るかは PR の説明にあります。

各手順には「なぜ」を添えています。Cloudflare に詳しくなくても、何のための作業かが分かるように書いています。

| 段階 | 誰が | 本番への影響 |
| --- | --- | --- |
| A. ドメインを Cloudflare に移す | 人 | 中身はさくらのまま。メールも今までどおり。ただし、切り替えた直後は、Cloudflare の証明書が発行されるまで https がエラーになることがある（A-5）。www.ohgetsu.com がサイトに転送されるようになる |
| B. D1・R2・Access を作る | 人 | `/admin` の手前に Access のログインが増える（Basic 認証もそのまま残る） |
| C. 手元で動きを確かめる | 人 | なし |
| D. データを移す | 人と Claude | なし。本番の D1 と R2 は、切り替えまでどこからも使われていない |
| E. ステージングで通して確かめる | 人と Claude | なし（`stg.ohgetsu.com` で、新しい web と API を本物のデータで動かす） |
| F. 切り替える | 人と Claude | 見る人にはほぼ止まらない。管理画面での更新を 30 分〜1 時間止める |
| G. 片付ける | 人と Claude | なし（切り替えから 1〜2 週間後。これ以降はさくらに戻せない） |
| 補足. さくらの VM を守る | 人 | なし（Postgres のポートを外から塞ぐ） |

---

## 先に知っておくとよい言葉

| 言葉 | 意味 |
| --- | --- |
| ゾーン（Zone） | Cloudflare に登録した 1 つのドメイン（ここでは `ohgetsu.com`）。DNS・証明書・転送のルールなどは、ゾーンごとに設定する |
| ネームサーバー | 「`ohgetsu.com` の住所（IP アドレス）はどこか」に答えるサーバー。今まで Gandi が答えていたのを、Cloudflare が答えるように変えるのが A |
| Proxied（オレンジの雲）／DNS only（灰色の雲） | DNS のレコードごとの設定。Proxied にすると、通信がいったん Cloudflare を通る。そのおかげで、証明書・キャッシュ・転送・Access・Workers が効く。DNS only は住所を答えるだけで、通信は Cloudflare を通らない。メールのレコードは DNS only にする（Cloudflare はメールを中継しないため） |
| エッジ証明書／オリジン | ブラウザから Cloudflare までの https に使うのがエッジ証明書（Cloudflare が無料で発行する）。Cloudflare の先にある本物のサーバー（今はさくらの VM）をオリジンと呼ぶ |
| Workers | Cloudflare の上でプログラムを動かす仕組み。サーバーを持たずに済む。web（Next.js）と API（Hono）をここで動かす |
| D1 | Workers から使うデータベース（SQLite）。Postgres の代わり |
| R2 | 画像などのファイルの置き場所。さくらのオブジェクトストレージの代わり |
| Zero Trust／Access | 指定したページの手前にログイン画面を置く仕組み。`/admin` を自分だけが開けるようにする。Basic 認証の代わり |
| wrangler | Cloudflare を操作するコマンド。`npx wrangler ...` で使う |
| binding | Worker から D1 や R2 を使うためのつなぎ。`api/wrangler.jsonc` に書く（例：`DB` という名前で D1 の `ohgetsu` を使う） |
| migration | テーブルを作ったり変えたりする SQL。`api/drizzle/` にあり、どこまで流したかは D1 の中の `d1_migrations` テーブルに記録される |

---

## A. ドメインを Cloudflare に移す

**なぜ：** Workers・Access・R2 の独自ドメインは、どれも「ドメインが Cloudflare のゾーンになっていること」が前提です。そこで、アプリを移す前に、まず DNS の窓口だけを Cloudflare に移します。この段階では、通信の行き先は今までどおりさくらの VM です。DNS の移行とアプリの移行を分けることで、問題が起きたときに原因を切り分けやすくなります。

### A-1. Gandi の今の DNS レコードを控える

1. Gandi にログイン → **Domain** → `ohgetsu.com` → **DNS Records**
2. 「テキストで表示（Text mode）」に切り替え、全部をコピーして手元に保存する

**なぜ：** Cloudflare に移った後は、Cloudflare にあるレコードだけが使われます。写し忘れたレコードは、ネームサーバーを変えた瞬間に無かったことになります。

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

> **メールのレコードは、使っているかどうかにかかわらず写してください。** Gandi のメールボックスや転送を使っていると、写し忘れたままネームサーバーを変えた時点でメールが届かなくなります。使っていなくても、写しておけば害はありません。
>
> 2026-12 時点で、メールの送受信は使っていないと確かめました。移行が終わった後、次のどちらかにしてよい状態です。
> - そのまま残す（害はない）
> - メールのレコードを消し、「このドメインからはメールを送らない」と宣言する（SPF を `v=spf1 -all`、DMARC を `p=reject` にする）。なりすましメールに `ohgetsu.com` を使われにくくなる

### A-2. Gandi で DNSSEC が有効なら、先に無効にする

**Domain** → `ohgetsu.com` → **DNSSEC** を開き、鍵が登録されていれば削除します。

**なぜ：** DNSSEC は「この DNS の答えは本物か」を署名で確かめる仕組みです。Gandi の鍵が登録されたままネームサーバーを Cloudflare に変えると、Cloudflare の答えが「署名が合わない偽物」として扱われます。そうなると名前が引けなくなり、サイトにもメールにも届かなくなります。無効にした後、念のため数時間あけてから A-5 に進むのが安全です。

### A-3. Cloudflare に ohgetsu.com を追加する

1. Cloudflare のダッシュボードに、会社の **Xtimmune のアカウント**でログインする（右上のアカウントの切り替えで確かめる。2026-12 時点の名前は「R_nakadoi@xtimmune.com's Account」で、会社の `demo.xtimmune.com` も載っている）
2. **Add a domain**（ドメインを追加）→ `ohgetsu.com` を入力 → DNS レコードの自動読み込み（Quick scan）を選ぶ
   - AI のクローラーを止めるかどうかを聞かれたら、どちらでも構いません（後から変えられます）
3. プランは **Free** を選ぶ
4. 画面に出る **2つのネームサーバー**（`xxx.ns.cloudflare.com`）を控える（まだ Gandi では変えない）

**なぜ Xtimmune のアカウントか：** 会社のほかのサイトと同じ場所で管理できるためです。

> 注意：このアカウントは、2026-12 時点では個人のメールアドレスの名前で作られていて、管理者がほかにいない可能性があります。その人がログインできなくなると、ohgetsu も会社のサイトも誰も触れなくなります。**Manage Account → Members** で、もう 1 人の管理者（Super Administrator）を加えておくのが安全です。

### A-4. レコードを A-1 の表に合わせ、TLS を設定する（ネームサーバーを変える前に）

1. **DNS** → **Records** を開き、A-1 の表と 1 行ずつ見比べる
   - **自動読み込みを信用しない。** 実際に、`_domainkey`（DKIM）と sectigo の CNAME は取りこぼされ、`api` と `www` は余計に読み込まれ、CNAME は勝手に Proxied になっていた。足りないものは **Add record** で足す
   - `api` と `www` が読み込まれていたら、**削除**する（`www` は A-7 で作り直す）
   - `ohgetsu.com` の A レコードだけを **Proxied**、ほかはすべて **DNS only** にする。MX と DKIM をオレンジにすると、メールが届かなくなる
   - Add record の既定は **A・Proxied** になっている。CNAME を足すときは、Type を変え、Proxy status のスイッチを切ってから保存する
   - Proxied の行に ⚠（This hostname is not covered by a certificate）が出るのは、この時点では正常。Cloudflare の証明書は、ドメインが Active になってから発行される
2. **SSL/TLS** → **Overview** で、暗号化のモードを **Full (strict)** にする
   - **なぜ：** Cloudflare からさくらの VM への通信も https にして、さらに VM の証明書が本物かを確かめさせるため。さくらの VM にある Let's Encrypt の証明書がそのまま使われる
   - 画面に「Full」とだけ出ている場合は、strict になっていない。Configure から **Full (strict)** を選び直す
   - Flexible にすると、さくらへの通信が暗号化されず、リダイレクトが繰り返されることもあるので、選ばない
3. **SSL/TLS** → **Edge Certificates** の **Always Use HTTPS** は、**切り替えが終わるまで OFF のまま**にする
   - **なぜ：** さくらの VM の certbot は、Let's Encrypt の証明書を更新するとき、http（80 番）で確認を受ける（`nginx/nginx.conf` の `/.well-known/acme-challenge/`）。ON にすると、その確認も Cloudflare が https に転送してしまい、証明書の更新が失敗するおそれがある。http から https への転送は今も nginx が行っているので、OFF でも困らない
   - 切り替えた後（さくらを使わなくなった後）に ON にする

### A-5. Gandi でネームサーバーを変える

Cloudflare の無料の証明書は、ドメインが Active になってから発行されます。そのため、Active になってから証明書ができるまでの間（たいていは数分〜十数分。上限は保証されていない）、`https://ohgetsu.com` がエラーになることがあります。**アクセスの少ない時間帯に行ってください。**

1. Gandi → **Domain** → `ohgetsu.com` → **Nameservers**
2. 「外部（External）」を選び、A-3 で控えた 2つを入れて保存する

**なぜ Gandi で変えるか：** ドメインを買った先（レジストラ）は Gandi のままです。「このドメインの DNS は誰に聞けばよいか」を世界に知らせているのがレジストラなので、そこで Cloudflare を指すように変えます。ドメインの更新料の支払いは、今までどおり Gandi で行います。

### A-6. 切り替わったことを確かめる

1. Cloudflare の画面でドメインが **Active** になるまで待つ（数分〜最大 24 時間）
2. **SSL/TLS** → **Edge Certificates** を開き、`ohgetsu.com, *.ohgetsu.com` の証明書が **Active** になるまで待つ
   - 「Pending Validation (TXT)」と出ている間は発行の途中。確認用の TXT レコード（`_acme-challenge`）は Cloudflare が自分で用意するので、何もしなくてよい
3. 手元で次を実行する

```sh
dig NS ohgetsu.com +short                          # *.ns.cloudflare.com が2つ出る
curl -sI https://ohgetsu.com | grep -i '^server'   # server: cloudflare
dig MX ohgetsu.com +short                          # spool.mail.gandi.net と fb.mail.gandi.net が出る
dig TXT gm1._domainkey.ohgetsu.com +short          # 何か出る（CNAME の先の値）
dig A api.ohgetsu.com +short                       # 何も出ない
```

ブラウザでトップページ、検索、店のページ、`/admin`（Basic 認証）が今までどおり動くことを確かめます。

> 手元の Mac が古い DNS の答えを覚えていて、`curl` が「名前が引けない」と失敗することがあります。その場合は、少し待つか、`dig @1.1.1.1 ohgetsu.com` のように Cloudflare の DNS に直接聞いて確かめます。

### A-7. www.ohgetsu.com を ohgetsu.com に転送する

今は `www.ohgetsu.com` を開くと Gandi の「駐車中」ページが出ます。Cloudflare で、サイトへの転送に直します。

1. **DNS** → **Records** → **Add record**：種類 `CNAME`、名前 `www`、中身 `ohgetsu.com`、**Proxied**
   - **なぜ Proxied か：** 転送のルール（次の 2）は、Cloudflare を通る通信にしか効かないため
2. **Rules** → **Redirect Rules** → **Create rule**
   - 名前：`www を ohgetsu.com へ`
   - 条件：**Custom filter expression** → Field **Hostname**、Operator **equals**、Value `www.ohgetsu.com`
   - 転送先：Type **Dynamic**、Expression `concat("https://ohgetsu.com", http.request.uri.path)`、Status code **301**、**Preserve query string** にチェック
   - **なぜ Dynamic か：** `www.ohgetsu.com/restaurants?x=1` を `ohgetsu.com/restaurants?x=1` に、パスとクエリを保ったまま転送するため。Static にすると、どのページもトップページに飛ぶ

確かめる：

```sh
curl -sI https://www.ohgetsu.com/restaurants | grep -iE '^(HTTP|location)'
# HTTP/2 301 と location: https://ohgetsu.com/restaurants が出る
```

---

## B. D1・R2・Access を作る

**なぜ：** 新しい web と API が動くための入れ物（データベース・画像の置き場所・ログインの仕組み）を、先に用意しておきます。作るだけなら、本番のサイトには影響しません（Access だけは、`/admin` の手前にログインが増えます）。

A が Active になってから行います。コマンドはすべてリポジトリの `api/` で実行します。

### B-1. wrangler でログインする

```sh
cd api
npm ci
npx wrangler login       # ブラウザが開くので、Xtimmune のアカウントで許可する
npx wrangler whoami      # Xtimmune のアカウントが出ることを確かめる。Account ID を控える
```

アカウントが複数出る場合は、以降のコマンドの前に `export CLOUDFLARE_ACCOUNT_ID=<Xtimmune の Account ID>` を実行してください（違うアカウントに作ってしまうのを防ぐため）。

**なぜ：** wrangler は、手元の Mac から Cloudflare を操作するためのコマンドです。ログインすると、あなたの権限で D1 や R2 を作れるようになります。これは手元での作業用です。GitHub Actions からのデプロイには、B-6 で別の鍵（API トークン）を作ります。

### B-2. D1（データベース）を作る

```sh
npx wrangler d1 create ohgetsu --location apac
```

`--location apac` は、データベースを置く地域をアジア太平洋にする指定です。利用者が日本にいるので、近い場所に置きます。

途中で 2 つ質問されます。どちらも **no** と答えてください。
- 設定ファイルに書き足すか（Would you like Wrangler to add it on your behalf?）：`api/wrangler.jsonc` にはもう書いてあります。yes にすると、同じ設定が別の名前でもう 1 つ増え、ファイル全体の書式も変わってしまいます
- 手元での開発に本番の資源を使うか（connect to the remote resource）：手元では、wrangler が作る手元の D1 と R2 を使います。yes にすると、手元で試した操作が本番のデータを書き換えてしまいます

R2 のバケットを作るとき（B-3）も、同じ質問に同じように答えます。

表示された `database_id` を控え、`api/wrangler.jsonc` に入れます（B-5）。そのうえで、テーブルを作ります。

```sh
npx wrangler d1 migrations apply ohgetsu --remote
```

- **なぜ今テーブルを作るか：** 中身（本番のデータ）は D で入れますが、そのためには先にテーブルが必要です。テーブルを作るだけなら、どこからも使われていないので影響はありません
- 2 回目以降は「No migrations to apply!」と出ます。これは「もう全部流してある」という意味で、正常です。どこまで流したかは、D1 の中の `d1_migrations` テーブルに記録されています
- `npx wrangler d1 list` の表に出る `num_tables` は、すぐには更新されないことがあります。テーブルがあるかどうかは、`npx wrangler d1 execute ohgetsu --remote --command "SELECT name FROM sqlite_master WHERE type='table'"` で確かめます

### B-3. R2（画像の置き場所）を作る

1. ダッシュボード → **R2 Object Storage** を開く。初めて使うときは利用の開始を求められる。無料枠の範囲でも、**支払い方法の登録を求められることがあります**（10GB までは無料です）
2. バケットを作る

   ```sh
   npx wrangler r2 bucket create ohgetsu-images --location apac
   ```

3. 画像を配信するドメイン `images.ohgetsu.com` をバケットに付ける。ダッシュボード → **R2** → `ohgetsu-images` → **Settings** → **Custom Domains** → **Add** → `images.ohgetsu.com` を入れる
   （コマンドの場合は `npx wrangler r2 bucket domain add ohgetsu-images --domain images.ohgetsu.com --zone-id <ohgetsu.com の Zone ID> --min-tls 1.2`。Zone ID はドメインの Overview の右下にあります）
   - **なぜ独自ドメインか：** 画像の URL を `https://images.ohgetsu.com/...` にしておけば、将来置き場所を変えても URL は変わりません。Cloudflare のキャッシュも効くので、画像の表示が速くなります
4. **r2.dev の公開 URL は有効にしない**でください（キャッシュが効かず、レート制限もあるため）

確かめる：何か 1 枚上げて、ブラウザで開けることを確かめ、確かめ終わったら消します。

```sh
npx wrangler r2 object put ohgetsu-images/test.png --file ../web/public/images/ingredients/egg.png --content-type image/png --remote
# https://images.ohgetsu.com/test.png がブラウザで見えること
npx wrangler r2 object delete ohgetsu-images/test.png --remote
```

### B-4. Cloudflare Access で管理画面を守る

**なぜ：** 今の `/admin` は Basic 認証で守っています。Basic 認証は、1 組の ID とパスワードを知っていれば誰でも入れます。何度間違えても締め出されず、守っているのも画面だけで、さくらの API への書き込みは守っていません。Access に変えると、Cloudflare が「登録したメールアドレスに届くコード」で本人かどうかを確かめます。確かめられた人だけが、`/admin` と `/api/admin` に届くようになります。

1. ダッシュボード → **Zero Trust** を開く。初めてのときは、
   - チーム名を決める（例：`xtimmune`）。ログイン画面の URL `xtimmune.cloudflareaccess.com` になる。**このチームのドメインを控える**
   - プランは **Free**（50 人まで無料）を選ぶ
   - Xtimmune のアカウントでは、チーム `xtimmune.cloudflareaccess.com` が既にある。**チームは会社で 1 つを共有している**ので、新しく作らず、そのまま使う
2. **Integrations** → **Identity providers** に **One-time PIN** があることを確かめる（登録したメールアドレスに届くコードでログインする方式）。無ければ **Add an identity provider** → **One-time PIN** → **Add** で足す
   - ログインの方式は、会社の Zero Trust 全体で共通です。**足すだけにして、既にある方式は消したり変えたりしない**（ほかのアプリのログインに響く）
   - 足しても、それだけで誰かが管理画面に入れるようにはならない。入れる人は 3 の Policy で絞る
3. **Access** → **Applications** → **Add an application** → **Self-hosted**
   - Application name：`ohgetsu admin`
   - Session duration：`24 hours`（一度ログインすると、24 時間はログインし直さなくてよい）
   - 守る場所（Public hostname / Destinations）を **2つ**登録する
     - `ohgetsu.com` ／ パス `admin`
     - `ohgetsu.com` ／ パス `api/admin`
   - **なぜ 2 つか：** 画面（`/admin`）だけを守っても、その画面が呼ぶ API（`/api/admin`）に直接送られたら書き込めてしまうため
   - Policy：名前 `ohgetsu admin`、Action **Allow**、Include → **Emails** → 自分のメールアドレス**だけ**
4. 作ったアプリケーションの **Overview** で、**Application Audience (AUD) Tag** を控える
   - 画面で見つからない場合は、ログアウトした状態で `https://ohgetsu.com/admin` を開き、ログイン画面の URL に付いている `kid=` の後ろの 64 文字を控える。これも同じ値です
   - **なぜ AUD が要るか：** Access を通った通信には、Cloudflare が署名した「通行証」（JWT）が付きます。API は、その通行証が「このアプリ（AUD）宛てに、このチーム（チームのドメイン）が出したもの」かを確かめます。こうしておけば、万一 Access を通らずに API に届く道があっても、書き込みは拒否されます

確かめる：ブラウザで `https://ohgetsu.com/admin/restaurants` を開くと、Cloudflare のログイン画面が出ます。コードでログインした後、今までの Basic 認証が出て、管理画面が使えます。Basic 認証は、切り替えの日に外します。

> 注意：今のさくらの API（`/api/restaurants` への POST など）は、`/api/admin` の下にないので、Access では守られず、まだ誰でも書き込める状態のままです。これは切り替えで新しい API（`/api/admin/*`）に移ると直ります。

### B-5. 控えた値を Claude に渡す（または自分で書く）

次の 3 つは秘密の値ではないので、`api/wrangler.jsonc` に書いてコミットします。

| 項目 | 例 | 書く場所 |
| --- | --- | --- |
| D1 の `database_id` | `xxxxxxxx-xxxx-...` | `d1_databases[0].database_id` |
| Access のチームのドメイン | `xtimmune.cloudflareaccess.com` | `vars.ACCESS_TEAM_DOMAIN` |
| Access の AUD | 64 文字の英数字 | `vars.ACCESS_AUD` |

**なぜ秘密ではないか：** どれも「どこを指すか」を表す名前で、これだけでは何もできません。D1 を操作するには API トークン（B-6）が、管理画面に入るには Access のログインが要ります。

### B-6. GitHub Actions からデプロイするための API トークン（切り替えの前までに）

**なぜ：** main に push したとき、GitHub Actions が自動でテストし、Workers にデプロイし、D1 に migration を流すようにします。GitHub のサーバーには B-1 のログインが無いので、代わりに「この操作だけしてよい」という鍵（API トークン）を渡します。権限を必要な分だけに絞っておけば、万一漏れても被害はその範囲に収まります。

1. ダッシュボード → 右上の人のアイコン → **Profile** → 左の **API credentials** → **API tokens** → **Create Token**
2. **Token name**：`ohgetsu-github-deploy`（後で一覧を見たとき、何の鍵か分かるように）
3. **Policies** の一覧から **Edit Cloudflare Workers** を押す。中身が 3 つの policy（Zone・Account・User）に分かれて入るので、それぞれ鉛筆のアイコンで直す
   - **Zone policy**：`Include` ／ `Specific zone` ／ **`ohgetsu.com`**。権限は Workers Routes の Edit だけ（そのまま）
   - **Account policy**：対象を **Xtimmune のアカウント**（2026-12 時点の名前は「R_nakadoi@xtimmune.com's Account」。会社の `demo.xtimmune.com` も載っているアカウント）にする。**Developer Platform** を開き、チェックを次のとおりにする（右上の数が **5/64** になる）

     | 権限 | どうするか | 理由 |
     | --- | --- | --- |
     | D1 | **Edit を足す** | migration を流すため（テンプレートに入っていない） |
     | Workers Scripts | Edit のまま | web と API の Worker をデプロイするため |
     | Workers R2 Storage | Edit のまま | API の Worker が R2 につながっているため |
     | Workers Observability | Edit のまま | 両方の Worker でログの記録を有効にしているため |
     | Workers Tail | Read のまま | 本番のログを見るため |
     | **Cloudflare Pages** | **外す** | ohgetsu は使わない。残すと、同じアカウントにある会社の Pages のサイトを書き換えられる |
     | Containers・Workers Agents Configuration・Workers Builds Configuration・Workers KV Storage | **外す** | ohgetsu は使わない（ビルドは GitHub Actions で行い、KV も使っていない） |

     Developer Platform の外にある **Account Settings** の Read は、そのまま残す（wrangler がアカウントの情報を読むため）
   - **User policy**：User Details と Memberships の Read だけ（そのまま）。**API Tokens にはチェックを入れない**（入れると、このトークンで新しいトークンを作れてしまう）
   - **なぜ絞るか：** Zone はゾーンごとに絞れますが、Account policy はアカウント全体が対象になります。同じアカウントには会社のほかのサイトもあるので、使わない権限は外しておきます
4. **Token expiration** は **No expiration**、**Client IP address filtering** は空欄のまま
   - GitHub Actions のサーバーの IP アドレスは毎回変わるので、IP では絞れません
   - 期限を付ける場合は、切れた日にデプロイが失敗するので、カレンダーに入れておいてください
5. **Continue to summary** で、上の内容になっているかを確かめて **Create Token**
6. 表示されたトークンを**その場でコピー**する。**この画面を閉じると、二度と表示されません**（なくしたら作り直す）
   - 画面に出る `curl ... /user/tokens/verify` のコマンドを手元で実行し、`"status": "active"` が出れば有効です
7. GitHub のリポジトリ → **Settings** → **Secrets and variables** → **Actions** → **New repository secret** で、2 つ登録する

   | Name | Secret |
   | --- | --- |
   | `CLOUDFLARE_API_TOKEN` | 6 でコピーしたトークン |
   | `CLOUDFLARE_ACCOUNT_ID` | `a4e8ef0447fdd0ccab2578209bee9ef8`（`npx wrangler whoami` でも出る） |

- トークンは、チャット・Issue・コミットに**貼らない**でください。貼ってしまったら、API Tokens の画面で **Roll**（作り直し）か削除をします
- このトークンは、**作った人の Cloudflare のアカウントに結びつきます**。作った人が会社のアカウントから外れると、トークンも使えなくなり、デプロイが止まります。そのときは、別の人が作り直して Secret を差し替えます
- 後で足りない権限が分かったら（例：ステージング用のドメインの設定）、トークンの **Edit** から権限を足せます。Secret の差し替えは要りません

---

## C. 手元で動きを確かめる

**なぜ：** 本番に出す前に、新しい API と web を手元でつないで、管理画面を一通り触ります。特に **PDF の取り込みは、文字の取り出しをブラウザに移した**ので、実際のアレルゲン表 PDF で確かめてください（自動テストには実物の PDF を入れていません）。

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

- 手元の D1 と R2 は、`api/.wrangler/` の中にあるファイルです。本番の D1 と R2 には触りません
- web の `npm run dev` を動かすと、`web/src/lib/$path.ts` の書式が変わることがあります（自動で作られるファイルのため）。中身は同じなので、コミットせずに `git checkout` で戻して構いません

確かめること：

- [ ] `/admin/restaurants` で店を作れる（画像あり・なし）。営業停止にした店も一覧に出る
- [ ] 店を編集できる。画像を変えずに保存しても、画像が残る
- [ ] メニューを作れる・編集できる・削除できる。アレルギー情報の付け外しが反映される
- [ ] PDF の取り込み：実際のアレルゲン表 PDF を読み込み、メニューの候補が今の本番と同じように出る
- [ ] 公開の画面で、アレルギー情報で絞り込んだ検索ができる

気づいたことがあれば、画面とその時の操作を教えてください。

---

## D. データを移す（練習は何度でもやり直せる）

**なぜ練習するか：** 切り替えの日に初めてデータを移すと、変換の失敗に気づいたときにはサイトが止まっています。先に本物のデータで変換と確認を済ませておけば、当日は同じ手順を流し直すだけで済みます。練習では、手元の D1 にだけ入れるので、本番には影響しません。

### D-1. さくらの Postgres から dump を取る

dump は、データベースの中身をまるごと SQL の文に書き出したファイルです。

```sh
mkdir -p ~/Desktop/ohgetsu-migration
ssh <user>@163.43.158.95 'docker exec ohgetsu-db sh -c '\''pg_dump -U "$POSTGRES_USER" --data-only --column-inserts ohgetsu'\''' > ~/Desktop/ohgetsu-migration/dump-$(date +%Y%m%d).sql
```

- dump は**リポジトリの外**に置きます（コミットしない）。店やメニューのデータが入っているためです
- DB のユーザー名は、コンテナの環境変数（`POSTGRES_USER`）からその場で取るので、調べなくて構いません。引用符を重ねているのは、`$POSTGRES_USER` を手元の Mac ではなくコンテナの中で展開させるためです
- `--data-only` はテーブルの形を含めず中身だけを、`--column-inserts` は 1 行ずつ列の名前付きの INSERT 文で書き出す指定です。テーブルの形は D1 側の migration で作ってあり、列の名前があれば変換スクリプトが列を取り違えません

### D-2. D1 用の SQL に変えて、手元の D1 で確かめる

変換のスクリプト（`api/scripts/convert-pg-dump.mjs`）は、移行が終わったので消した。見るときは `git show ec7e802:api/scripts/convert-pg-dump.mjs` で取り出せる。

```sh
cd api
node scripts/convert-pg-dump.mjs ~/Desktop/ohgetsu-migration/dump-YYYYMMDD.sql ~/Desktop/ohgetsu-migration/d1-YYYYMMDD.sql
npx wrangler d1 execute ohgetsu --local --file=$HOME/Desktop/ohgetsu-migration/d1-YYYYMMDD.sql
```

**なぜ変換が要るか：** Postgres と D1（SQLite）では、日時の書き方や、テーブルの名前が少し違うためです。変換スクリプトは次のことをします。

- 日時を ISO 8601（例：`2025-12-29T07:31:54.280Z`）にする。新しい API はこの形で日時を保存するため
- Prisma が自動で作っていた中間テーブル `_ingredientsTomenus`（列 `A` が食材、`B` がメニュー）を、名前の分かりやすい `menu_ingredients` にする
- 画像の URL を、さくらのオブジェクトストレージから `https://images.ohgetsu.com/` に書き換える（画像のキーはそのまま）
- 知らないテーブル・想定外の画像 URL・参照先の無い行があれば、そこで止まる。黙って欠けたデータを入れないため
- 先に全部の行を消してから入れるので、何度流しても同じ結果になる

確かめること：

- テーブルごとの行数が、dump の INSERT の数と一致する（2026-12-03 の dump では、ジャンル 112・食材 28・店 3・メニュー 82・食材とメニューの紐付け 347）
- 手元の API（`npm run dev`）と本番の API（`https://ohgetsu.com/api/...`）の応答が一致する。ジャンル・食材・店の一覧、店の詳細、店ごとのメニュー、アレルギーでの絞り込み、メニューの詳細を比べる
  - 画像の URL のドメインと、メニューに付いた食材の**並び順**だけは違ってよい（並び順は、今の本番ももともと決めていない）

確かめ終わったら、同じファイルを本番の D1 にも入れて構いません（`--local` を `--remote` に変え、`--yes` を付ける）。本番の D1 は切り替えまでどこからも使われておらず、E のステージングで本物のデータを見るのに使います。切り替えのときに、管理画面での更新を止めた後に取った dump で、もう一度入れ直します（先に全部消すので、ステージングで書き込んだものは残りません）。

### D-3. 画像を R2 に移す

画像は数枚しかないので、rclone などの道具は使わず、公開されている URL から取ってきて同じキーで R2 に入れます。dump に出てくる URL だけを移すので、どこからも使われていない画像は移しません。

```sh
cd api
D=~/Desktop/ohgetsu-migration; mkdir -p $D/images
grep -o "https://s3.isk01.sakurastorage.jp/ohgetsu/[^']*" $D/dump-YYYYMMDD.sql | sort -u | while read -r u; do
  key=${u#https://s3.isk01.sakurastorage.jp/ohgetsu/}
  f="$D/images/$(echo "$key" | tr '/$' '__')"
  curl -sf -o "$f" "$u" && npx wrangler r2 object put "ohgetsu-images/$key" --remote --file="$f" --content-type="$(file -b --mime-type "$f")"
done
```

- **なぜキーを変えないか：** D-2 で、DB の画像の URL は「ドメインだけを変え、キーはそのまま」に書き換えています。キーを変えると、DB の URL と R2 の画像が合わなくなります
- 古い画像には、キーに `$` が付いたもの（例：`restaurants/$1766993569707-...`）があります。昔のコードの書き間違いでできたものですが、そのまま移せば表示に問題はありません
- 入れた後、`https://images.ohgetsu.com/<key>` がそれぞれ 200 を返し、元の画像と同じ中身であることを確かめます
- R2 に画像を入れても、今のサイトはさくらの画像を使い続けるので、影響はありません。同じキーで上書きするだけなので、切り替えのときにもう一度流して構いません（それまでに増えた画像も入る）

2026-12-03 に、その時点の 9 枚を移し、全部が元と同じ中身で表示されることを確かめました。

---

## E. ステージングで通して確かめる

**なぜ：** 手元（C）では、本物の Cloudflare の上で動かしたときの問題（Worker のサイズ、ルート、Access、R2 の独自ドメイン）は分かりません。切り替えの前に、本番と同じ Worker・D1・R2 を `stg.ohgetsu.com` に付けて、本物のデータで通して動かします。

**しくみ：** ステージング用に別の Worker や D1 は作りません。切り替えの後に本番で使うものを、先に `stg.ohgetsu.com` にだけ付けておきます（`web/wrangler.jsonc` と `api/wrangler.jsonc` の `routes`）。切り替えでは、そこに `ohgetsu.com` のルートを足すだけです。ステージングで確かめたものが、そのまま本番になります。

- **デプロイ：** `.github/workflows/deploy.yml` が、テストを通してから D1 の migration・API・web の順に出します。切り替えまでは、移行のブランチ（`feat/cloudflare-api`）への push でも動きます
- **API の URL：** web は API を相対パスの `/api` で呼びます（ビルド時の `NEXT_PUBLIC_BACKEND_URL=/api`）。同じドメインの `/api/*` は API の Worker に届くので、同じビルドが stg でも本番でも動きます
- **気をつけること：** ステージングの管理画面で書き込むと、本番の D1 と R2 に入ります。D1 は切り替えのときに入れ直すので残りませんが、R2 に上げた画像は残ります（害はありません）

### E-1. stg.ohgetsu.com の DNS レコードを作る

**DNS** → **Records** → **Add record**：Type `AAAA`、Name `stg`、IPv6 address `100::`、**Proxied**

- **なぜ `100::` か：** `stg.ohgetsu.com` の通信は、Cloudflare の中で Worker が受け取るので、その先のサーバーはありません。`100::` は「どこにも届かない」ことを表す決まった値で、Worker だけで動くドメインに使う定番の書き方です。Proxied にしないと、通信が Cloudflare を通らず、Worker に届きません

### E-2. ステージングの管理画面も Access で守る

**Zero Trust** → **Access** → **Applications** → `ohgetsu admin` を開き、守る場所（Destinations）に次の 2 つを足します。

- `stg.ohgetsu.com` ／ パス `admin`
- `stg.ohgetsu.com` ／ パス `api/admin`

**なぜ同じアプリに足すか：** API は、Access の通行証が `ohgetsu admin` の AUD 宛てかを確かめます。別のアプリを作ると AUD が変わり、ステージングの管理画面から API に書き込めなくなります。

Access を足す前でも、`stg.ohgetsu.com/api/admin/*` は通行証が無いので 403 を返し、書き込めません。

### E-3. 通して確かめる

- [ ] 公開の画面（トップ・検索・店・メニュー・ブログ）が出る。店とメニューの画像が出る
- [ ] `https://stg.ohgetsu.com/admin/restaurants` で Access のログインが出て、ログイン後に管理画面が使える
- [ ] 店とメニューの作成・編集・削除、画像の差し替え、PDF の取り込みができる
- [ ] `https://stg.ohgetsu.com/api/...` の応答が、本番（さくら）の API と一致する（D-2 と同じ比べ方）

2026-12-04 に、デプロイ（web は圧縮後 1.71MB で、無料プランの 3MB に収まった）、本番の D1 へのデータの投入、公開の API の応答が本番と一致すること、`/api/admin/*` が通行証無しでは 403 になることを確かめました。
その後、管理画面で店の作成・編集・営業停止（画像あり）、メニューの作成・編集・削除、PDF の取り込み（159 件の登録）を行い、D1 と R2 に正しく入ることを確かめました。

**Workers のプランについて（2026-12-04 時点は Free のまま）：** Free プランは 1 回のリクエストの CPU 時間が 10ms までです。ステージングでは、公開の API でも 18〜22ms、店の作成で 22ms、PDF の解析で 49ms、PDF からの一括登録で 504ms を使っていましたが、すべて成功しました。上限を超えても必ず止められるわけではないものの、止められない保証もありません。管理画面での一括登録はしばらく行わない予定なので、Free のまま切り替え、切り替えた後に `Error 1102`（上限超過）が出ていないかを見て、出たら Workers Paid（月 $5）にします。

---

## F. 切り替える

**何が起きるか：** `ohgetsu.com` の DNS（さくらの VM を指す A レコード）はそのままにして、Workers に `ohgetsu.com/*` と `ohgetsu.com/api/*` のルートを足します。ルートが付いた瞬間から、`ohgetsu.com` への通信は Cloudflare の中で Worker が受け取り、さくらの VM には届かなくなります。ルートを外せば、すぐにさくらに戻ります。

**止まる時間：** 見る人にとっては、ほぼ止まりません。ルートが付くまではさくらが、付いた後は Workers が答えるためです。止めるのは**管理画面での更新**だけで、dump を取ってから切り替え終わるまで（30 分〜1 時間）です。その間にさくらで更新すると、その分は新しい D1 に移りません。

**かかる時間：** 準備を除いて 30 分〜1 時間。アクセスの少ない時間帯に行います。

**役割：** 画面での操作（ダッシュボード、ブラウザでの確認）は人、コマンドと確認は Claude が行えます。以下では、どちらが行ってもよい手順には担当を書いていません。

### F-0. 前日までの準備

- [ ] `feat/cloudflare-api` の最新が stg にデプロイされていて、GitHub Actions の `deploy.yml` が成功している
- [ ] `npx wrangler whoami` で Xtimmune のアカウントにログインできる（`api/` で実行）
- [ ] さくらの VM に SSH できる（D-1 の dump に使う）
- [ ] Cloudflare のダッシュボードにログインできる（戻すときに使う）
- [ ] 戻し方（F-7）を読んでおく

### F-1. 管理画面での更新を止める

ここから F-6 が終わるまで、さくらの管理画面で店やメニューを変えないでください。

### F-2. いまの D1 の時点を控える

```sh
cd api
npx wrangler d1 time-travel info ohgetsu
```

表示された **bookmark** を控えます。**なぜ：** D1 は、過去 30 日の任意の時点に戻せます（Time Travel）。データを入れ替えた後に問題が見つかったとき、この bookmark を使って入れ替える前の状態に戻せます。

### F-3. データを移す

D-1・D-2・D-3 を、そのとおりに流します。違うのは次の 2 点だけです。

- D-2 では、`--local` で確かめた後、**`--remote --yes`** でも流す（本番の D1 に入れる。stg で試したデータはここで消える）
- D-3 は、この日の dump を使う（それまでに増えた画像も入る）

入れた後、本番の D1 の行数が dump の INSERT の数と一致することを確かめます。

```sh
npx wrangler d1 execute ohgetsu --remote --command "SELECT (SELECT count(*) FROM restaurants) r, (SELECT count(*) FROM menus) m, (SELECT count(*) FROM menu_ingredients) mi, (SELECT count(*) FROM genres) g, (SELECT count(*) FROM ingredients) i"
```

stg の API の応答が、さくらの API と一致することも確かめます（D-2 と同じ比べ方。URL を `https://stg.ohgetsu.com/api/...` にする）。**ここまでは、本番のサイトは何も変わっていません。** 問題があれば、ここで止めて延期できます。

### F-4. Workers に ohgetsu.com のルートを足す

`web/wrangler.jsonc` と `api/wrangler.jsonc` の `routes` に、本番のルートを 1 行ずつ足します（stg のルートは残す）。

```jsonc
// web/wrangler.jsonc
"routes": [
  { "pattern": "stg.ohgetsu.com/*", "zone_name": "ohgetsu.com" },
  { "pattern": "ohgetsu.com/*", "zone_name": "ohgetsu.com" }
],

// api/wrangler.jsonc
"routes": [
  { "pattern": "stg.ohgetsu.com/api/*", "zone_name": "ohgetsu.com" },
  { "pattern": "ohgetsu.com/api/*", "zone_name": "ohgetsu.com" }
],
```

コミットして `feat/cloudflare-api` に push すると、GitHub Actions がテストの後にデプロイします（3 分ほど）。**API の Worker が先にルートを持ち、数十秒後に web の Worker が続きます。** その間の数十秒は、`/api/*` が新しい API、それ以外のページがさくら、という状態になります。さくらの画面は、新しい API の公開の GET をそのまま使えるので（応答が同じことを D-2 で確かめた）、見る人への影響は、メニューの詳細の食材のアイコンがその数十秒だけ出ない程度です。

- **`/api/admin/*` 以外の書き込み口が消える：** さくらの API の書き込み（`POST /api/restaurants` など、Access で守られていなかったもの）は、新しい API には無いので 404 になります。B-4 の注意はここで解消します
- ブラウザで古いページを開いたままの人は、画面を切り替えたときに表示が崩れることがあります（古いページが、もう無いファイルを読もうとするため）。再読み込みで直ります

### F-5. Always Use HTTPS を ON にする

**SSL/TLS** → **Edge Certificates** → **Always Use HTTPS** を ON にします。

**なぜここで：** これまでは、さくらの nginx が http を https に転送していました。ルートが付いた後は通信が nginx に届かないので、Cloudflare に転送させます。A-4 で OFF にしていた理由（さくらの certbot の更新）は、さくらに通信が届かなくなったので無くなりました。

```sh
curl -sI http://ohgetsu.com/restaurants | grep -iE '^(HTTP|location)'
# HTTP/1.1 301 と location: https://ohgetsu.com/restaurants が出る
```

### F-6. 確かめる

**Workers が答えているか**（画像の URL で見分けられる。さくらはさくらのストレージ、新しい API は `images.ohgetsu.com` を返す）：

```sh
curl -s https://ohgetsu.com/api/restaurants | grep -o 'https://[^/"]*' | sort -u
# https://images.ohgetsu.com だけが出る
```

**ブラウザで（Claude はコマンドで同じことを確かめる）：**

- [ ] トップ・検索（アレルギーでの絞り込み）・店・メニューの詳細（食材のアイコン）・ブログが出る。店とメニューの画像が出る
- [ ] `https://www.ohgetsu.com/restaurants` が `https://ohgetsu.com/restaurants` に転送される
- [ ] `https://ohgetsu.com/admin/restaurants` で Access のログインが出て、ログイン後に管理画面が使える
- [ ] 管理画面で店を 1 つ編集して保存できる（確かめたら元に戻す）
- [ ] `https://ohgetsu.com/api/admin/restaurants` を、ログインしていない状態（シークレットウィンドウ）で開くと Access のログインに転送される
- [ ] Google Analytics のリアルタイムに、自分のアクセスが出る

ここまで終われば、管理画面での更新を再開して構いません（新しい管理画面で行う）。

### F-7. 戻すとき

**どんなときに戻すか：** F-6 で、公開の画面が出ない・データが欠けているなど、すぐに直せない問題が見つかったとき。

1. Cloudflare のダッシュボード → **Workers & Pages** → `ohgetsu-web` → **Settings** → **Domains & Routes** で、`ohgetsu.com/*` のルートを削除する。`ohgetsu-api` の `ohgetsu.com/api/*` も同じように削除する
   - **なぜダッシュボードで：** コードを直して push すると、テストとデプロイで数分かかります。ダッシュボードなら数十秒で戻せます。戻した後で、`wrangler.jsonc` からもルートを消してコミットします（残すと、次のデプロイでまたルートが付く）
2. **Always Use HTTPS** を OFF に戻す（さくらの certbot のため）
3. `curl -s https://ohgetsu.com/api/restaurants | grep -o 'https://[^/"]*' | sort -u` で、さくらのストレージの URL が出ることを確かめる

- さくらの DB は、F-1 で更新を止めた時点のまま残っています。**切り替えた後に新しい管理画面で行った更新は、さくらには戻りません**（戻した後に、さくらの管理画面でやり直す）
- 新しい D1 を入れ替える前に戻したいときは、F-2 の bookmark で `npx wrangler d1 time-travel restore ohgetsu --bookmark=<bookmark>` を実行します

### F-8. 切り替えた後の 1 週間

- 毎日 1 回、**Workers & Pages** → `ohgetsu-web` と `ohgetsu-api` → **Observability**（または **Metrics**）で、エラーが増えていないかを見る。特に `Error 1102`（CPU 時間の上限超過。E-3 の「Workers のプランについて」）が出ていたら、Workers Paid（月 $5）にする
- 問題が無ければ、G の片付けに進む

---

## G. 片付ける（切り替えから 1〜2 週間後）

**なぜ待つか：** 切り替えた直後に問題が見つかったとき、すぐにさくらに戻せるようにするためです。片付けると、さくらに戻すことはできなくなります。

**コードの片付け（Claude が `feat/cloudflare-api` で行う）：**

- [x] さくら向けの workflow（`deploy-web.yml`・`deploy-server.yml`・`deploy-nginx-db.yml`）と `server.yml` を消す。**main にマージする前に消すこと。** 残したままマージすると、main への push でさくらに古い仕組みのデプロイが走る
- [x] `deploy.yml` から、移行のブランチ（`feat/cloudflare-api`）の行を消す
- [x] stg のルートを `wrangler.jsonc` から消す（ルートが Workers から実際に外れるのは、main にマージした後のデプロイのとき）
- [x] `server/`・`nginx/`・`docker-compose.yml`・`web/Dockerfile`・`docs/letsencrypt-setup.md` を消し、README を直す

**PR のマージ（人が行う）：** PR #368 と #369 を main にマージする。マージした後、GitHub Actions の一覧で workflow の名前が「Deploy to Cloudflare」になる（それまでは、昔あった同じファイル名の「Deploy to Sakra Cloud」と表示される）。

**Cloudflare の片付け（人が行う）：**

- [x] **DNS**：`ohgetsu.com` の A レコード（`163.43.158.95`）を、AAAA `100::`（Proxied）に変える。さくらの VM を解約した後に、その IP アドレスが他人に割り当てられても、ohgetsu.com がそこを指さないようにするため
- [x] **DNS**：`stg` の AAAA レコードを消す
- [x] **Access**：`ohgetsu admin` の Destinations から、`stg.ohgetsu.com` の 2 つを消す

**さくらの片付け（人が行う）：**

- [x] 最後の dump（D-1）と、オブジェクトストレージの画像を手元に保管する（使われていた画像はすべて R2 にある。あわせて D1 を `wrangler d1 export ohgetsu --remote` で書き出した）
- [x] オブジェクトストレージのアクセスキーを無効にする（古い Docker イメージに焼き込まれているため、キーそのものを無効にする）。バケットのパーミッションではなく、サイトのアクセスキーを使っていた
- [x] VM・ディスク・パケットフィルタ・オブジェクトストレージ・コンテナレジストリを削除し、解約する

**GitHub の片付け（人が行う）：**

- [x] 使わなくなった Secrets を消す（`SAKURA_*`・`NEXT_PUBLIC_BASIC_AUTH_*`・`DB_USER`・`DB_PASSWORD`）。残るのは `CLOUDFLARE_ACCOUNT_ID`・`CLOUDFLARE_API_TOKEN`・`NEXT_PUBLIC_GOOGLE_ANALYTICS_ID`

**2026-12-05 に切り替え、2026-12-17 に片付けを終えた。** 本番は Cloudflare（Workers・D1・R2・Access）だけで動いている。

---

## 補足. さくらの VM の Postgres を外から塞ぐ

2026-12-03 に、さくらの VM の **5432 番（Postgres）がインターネットから誰でも接続できる**状態だと分かりました。Docker の `-p 5432:5432` で公開されていたためです（`.github/workflows/deploy-nginx-db.yml`）。Docker のポート公開は VM の中のファイアウォール（ufw）を素通りするので、VM の外にある **さくらのパケットフィルタ**で塞ぎました。

**なぜ移行の途中でも塞ぐか：** さくらの VM は、切り替えの後も 1〜2 週間は動かしておきます。その間ずっと、DB のパスワードを総当たりで試され続けるおそれがあるためです。

手順（さくらのクラウドのコントロールパネル）：

1. VM と同じゾーン（ohgetsu は **東京第2ゾーン**）を選ぶ。パケットフィルタはゾーンごとにあり、別のゾーンで作ったものは VM に付けられない
2. **ネットワーク** → **パケットフィルタ** → **追加**。ルールのコピー元は「なし」、名前は `ohgetsu-block-db`
3. 作ったパケットフィルタを開き、ルールを**この順で** 2 つ入れて、**保存（反映）を押す**

   | 順 | プロトコル | 送信元 | 宛先ポート | アクション |
   | --- | --- | --- | --- | --- |
   | 1 | `tcp` | 空欄（すべて） | `5432` | 拒否 |
   | 2 | `ip` | 空欄（すべて） | ― | 許可 |

   - パケットフィルタは、ルールを上から順に見て、どれにも当てはまらない通信は捨てます。2 の「全部許可」を忘れると、サイトも SSH も止まります
   - 順番が逆だと、1 行目の「全部許可」に先に当てはまり、5432 番が塞がれません
   - 保存を押さないと、ルールは効きません（実際に、保存し忘れて塞がっていなかったことがあった）
4. **サーバ** → `ohgetsu` → **NIC** タブ → 共有セグメントの行の右端の ▼ → パケットフィルタを `ohgetsu-block-db` にする。再起動は要りません
   - 同じゾーンにある別のサーバ（zasso lens）の NIC には付けない

確かめる：

```sh
nc -z -G 5 163.43.158.95 5432 && echo open || echo closed   # closed
nc -z -G 5 163.43.158.95 22   && echo open || echo closed   # open
curl -s -o /dev/null -w "%{http_code}\n" https://ohgetsu.com/api/genres   # 200
```

server から DB への接続は、VM の中の Docker のネットワークを通るので、パケットフィルタの影響を受けません。サイトや SSH がつながらなくなったら、NIC の画面でパケットフィルタを「なし」に戻せば、すぐに元に戻ります。さくらを解約するときに、パケットフィルタも一緒に消します。
