// さくらの Postgres の dump を、D1 に流せる SQL に変える（移行のときだけ使う）。
//
// dump の取り方（リポジトリの外に置く。dump はコミットしない）:
//   ssh <user>@<host> 'docker exec ohgetsu-db sh -c '\''pg_dump -U "$POSTGRES_USER" --data-only --column-inserts ohgetsu'\''' > dump.sql
// 使い方:
//   node scripts/convert-pg-dump.mjs <dump.sql> <out.sql>
//   npx wrangler d1 execute ohgetsu --local --file=<out.sql>    # 手元で確かめる
//   npx wrangler d1 execute ohgetsu --remote --file=<out.sql>   # 本番の D1 に入れる
//
// していること:
// - 既存の行を消してから入れる（何度流しても同じ結果になる）
// - 日時（UTC の timestamp）を ISO 8601（末尾 Z）にする
// - Prisma の暗黙の中間テーブル _ingredientsTomenus(A=食材, B=メニュー) を menu_ingredients にする
// - 画像の URL を、さくらのオブジェクトストレージから R2 の公開ドメインに書き換える（キーは変えない）
import { readFileSync, writeFileSync } from 'node:fs';

const SAKURA_IMAGE_BASE = 'https://s3.isk01.sakurastorage.jp/ohgetsu/';
const R2_IMAGE_BASE = 'https://images.ohgetsu.com/';

// D1 に入れる順（外部キーの親が先）。消すときは逆順。
const TABLES = {
  genres: { from: 'genres', columns: ['id', 'name'] },
  ingredients: { from: 'ingredients', columns: ['id', 'name', 'pic'] },
  restaurants: {
    from: 'restaurants',
    columns: [
      'id',
      'name',
      'pic',
      'genreId',
      'createdAt',
      'updatedAt',
      'deletedAt',
    ],
    timestamps: ['createdAt', 'updatedAt', 'deletedAt'],
    images: ['pic'],
  },
  menus: {
    from: 'menus',
    columns: [
      'id',
      'name',
      'pic',
      'restaurantId',
      'note',
      'createdAt',
      'updatedAt',
    ],
    timestamps: ['createdAt', 'updatedAt'],
    images: ['pic'],
  },
  menu_ingredients: {
    from: '_ingredientsTomenus',
    columns: ['menuId', 'ingredientId'],
    rename: { B: 'menuId', A: 'ingredientId' },
  },
};
const IGNORED = new Set(['_prisma_migrations']);

function parseInserts(sql) {
  const rows = new Map();
  const head = /INSERT INTO public\.("?)(\w+)\1 \(([^)]*)\) VALUES \(/g;
  let m;
  while ((m = head.exec(sql))) {
    const table = m[2];
    const columns = m[3].split(',').map((c) => c.trim().replace(/^"|"$/g, ''));
    const { values, end } = parseValues(sql, head.lastIndex);
    head.lastIndex = end;
    if (values.length !== columns.length) {
      throw new Error(
        `${table}: 列の数 ${columns.length} と値の数 ${values.length} が合わない`
      );
    }
    if (!rows.has(table)) rows.set(table, []);
    rows
      .get(table)
      .push(Object.fromEntries(columns.map((c, i) => [c, values[i]])));
  }
  return rows;
}

// VALUES ( の直後から、閉じかっこまでを読む。値は文字列・null・数値（真偽値は今のスキーマに無い）
function parseValues(sql, i) {
  const values = [];
  for (;;) {
    while (sql[i] === ' ') i++;
    if (sql[i] === "'") {
      let s = '';
      i++;
      for (;;) {
        if (sql[i] === "'" && sql[i + 1] === "'") {
          s += "'";
          i += 2;
        } else if (sql[i] === "'") {
          i++;
          break;
        } else if (i >= sql.length) {
          throw new Error('文字列が閉じていない');
        } else {
          s += sql[i++];
        }
      }
      values.push(s);
    } else if (sql.startsWith('NULL', i)) {
      values.push(null);
      i += 4;
    } else if (/[-\d]/.test(sql[i])) {
      // 数値は _prisma_migrations にしか無く、そこは捨てる
      const num = /^-?\d+(\.\d+)?/.exec(sql.slice(i))[0];
      values.push(num);
      i += num.length;
    } else {
      throw new Error(`読めない値: ${sql.slice(i, i + 40)}`);
    }
    while (sql[i] === ' ') i++;
    if (sql[i] === ',') {
      i++;
    } else if (sql[i] === ')') {
      return { values, end: i + 1 };
    } else {
      throw new Error(`値の後ろが読めない: ${sql.slice(i, i + 40)}`);
    }
  }
}

// Prisma の DateTime は timestamp(3)（タイムゾーン無し、中身は UTC）
function toIso(value) {
  const d = new Date(value.replace(' ', 'T') + 'Z');
  if (Number.isNaN(d.getTime())) throw new Error(`日時が読めない: ${value}`);
  return d.toISOString();
}

function toImageUrl(value) {
  if (value === null || value === '') return value;
  if (value.startsWith(SAKURA_IMAGE_BASE))
    return R2_IMAGE_BASE + value.slice(SAKURA_IMAGE_BASE.length);
  throw new Error(`想定していない画像の URL: ${value}`);
}

const literal = (v) => (v === null ? 'NULL' : `'${v.replaceAll("'", "''")}'`);

function convert(sql) {
  const parsed = parseInserts(sql);
  for (const table of parsed.keys()) {
    const known =
      IGNORED.has(table) || Object.values(TABLES).some((t) => t.from === table);
    if (!known) throw new Error(`知らないテーブル: ${table}`);
  }

  const out = ['-- scripts/convert-pg-dump.mjs で作った。コミットしない。', ''];
  for (const name of Object.keys(TABLES).reverse())
    out.push(`DELETE FROM ${name};`);
  out.push('');

  const counts = {};
  const ids = {};
  for (const [name, def] of Object.entries(TABLES)) {
    const source = parsed.get(def.from) ?? [];
    const rows = source.map((raw) => {
      const row = {};
      for (const [k, v] of Object.entries(raw)) row[def.rename?.[k] ?? k] = v;
      for (const c of def.timestamps ?? [])
        if (row[c] !== null) row[c] = toIso(row[c]);
      for (const c of def.images ?? []) row[c] = toImageUrl(row[c]);
      for (const c of Object.keys(row)) {
        if (!def.columns.includes(c))
          throw new Error(`${name}: D1 に無い列 ${c}`);
      }
      return row;
    });
    ids[name] = new Set(rows.map((r) => r.id));
    for (const row of rows) {
      const cols = def.columns.map((c) => `"${c}"`).join(', ');
      const vals = def.columns.map((c) => literal(row[c] ?? null)).join(', ');
      out.push(`INSERT INTO ${name} (${cols}) VALUES (${vals});`);
    }
    counts[name] = rows;
  }

  // 外部キーの先が全部あるか（D1 は外部キーを確かめるので、流す前に分かるようにする）
  const check = (rows, col, parent) => {
    for (const r of rows) {
      if (!ids[parent].has(r[col]))
        throw new Error(`${parent} に無い ${col}: ${r[col]}`);
    }
  };
  check(counts.restaurants, 'genreId', 'genres');
  check(counts.menus, 'restaurantId', 'restaurants');
  check(counts.menu_ingredients, 'menuId', 'menus');
  check(counts.menu_ingredients, 'ingredientId', 'ingredients');

  return { sql: out.join('\n') + '\n', counts };
}

const [input, output] = process.argv.slice(2);
if (!input || !output) {
  console.error(
    '使い方: node scripts/convert-pg-dump.mjs <dump.sql> <out.sql>'
  );
  process.exit(1);
}
const { sql, counts } = convert(readFileSync(input, 'utf8'));
writeFileSync(output, sql);
for (const [name, rows] of Object.entries(counts))
  console.log(`${name}: ${rows.length}`);
