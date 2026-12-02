import { z } from '@hono/zod-openapi';

/**
 * API の入出力のスキーマ。
 * 名前（.openapi('XxxDto')）と形は NestJS の DTO にそろえてある。
 * web はこの OpenAPI から型付きのクライアント（web/src/types/generated/Api.ts）を
 * 作っているので、ここを変えると web の型も変わる。
 */

// ── 出力 ──

export const GenreSchema = z
  .object({ id: z.string(), name: z.string() })
  .openapi('GenreDto');

export const IngredientSchema = z
  .object({ id: z.string(), name: z.string(), pic: z.string() })
  .openapi('IngredientDto');

/** 画像のない店・メニューは null */
const nullableUrl = z.string().nullable();

export const RestaurantSchema = z
  .object({
    id: z.string().openapi({ description: 'レストランID' }),
    name: z.string().openapi({ description: 'レストラン名' }),
    pic: nullableUrl.openapi({ description: 'レストランの画像URL' }),
    genre: GenreSchema.openapi({ description: 'ジャンル' }),
    deletedAt: z
      .string()
      .nullable()
      .openapi({ format: 'date-time', description: '営業停止日時' }),
  })
  .openapi('RestaurantDto');

export const MenuSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    pic: nullableUrl,
    note: z.string().nullable(),
    ingredients: z.array(IngredientSchema),
  })
  .openapi('MenuDto');

export const DeleteMenuSchema = z
  .object({ result: z.boolean() })
  .openapi('DeleteMenuDto');

export const ParsedCellSchema = z
  .object({
    ingredientId: z.string().optional(),
    ingredientName: z.string(),
    status: z.enum(['contains', 'contact', 'none']),
  })
  .openapi('ParsedCellDto');

export const ParsedMenuRowSchema = z
  .object({
    name: z.string(),
    cells: z.array(ParsedCellSchema),
    note: z.string().optional(),
  })
  .openapi('ParsedMenuRowDto');

export const ParsePdfResultSchema = z
  .object({
    menus: z.array(ParsedMenuRowSchema),
    ingredients: z.array(
      z
        .object({ id: z.string(), name: z.string() })
        .openapi('ParsedIngredientDto')
    ),
    unmatchedColumns: z.array(
      z.object({ headerText: z.string() }).openapi('UnmatchedColumnDto')
    ),
  })
  .openapi('ParsePdfResultDto');

export const ErrorSchema = z
  .object({
    statusCode: z.number(),
    message: z.union([z.string(), z.array(z.string())]),
    error: z.string(),
  })
  .openapi('ErrorDto');

// ── 入力 ──

export const IdParamSchema = z.object({
  id: z.string().openapi({ param: { name: 'id', in: 'path' } }),
});

/**
 * multipart/form-data の項目。web の生成クライアントは、値のない項目も
 * 文字列の "undefined" として送ってくるので、それを「未指定」として扱う。
 */
const formText = () =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === 'undefined' ? undefined : v));

/** multipart/form-data のファイル。File でなければ（"undefined" など）未指定 */
const formFile = (description: string) =>
  z
    .unknown()
    .optional()
    .transform((v) => (v instanceof File && v.size > 0 ? v : undefined))
    .openapi({ type: 'string', format: 'binary', description });

/** multipart/form-data では真偽値も文字列で届く */
const formBoolean = (description: string) =>
  z
    .union([z.boolean(), z.string()])
    .transform((v) => v === true || v === 'true')
    .openapi({ type: 'boolean', description });

export const CreateRestaurantSchema = z
  .object({
    name: z.string().min(1).openapi({ description: 'レストラン名' }),
    pic: formFile('写真'),
    genreId: z.string().min(1).openapi({ description: 'ジャンルID' }),
    isOpen: formBoolean('営業開始フラグ'),
  })
  .openapi('CreateRestaurantDto');

export const UpdateRestaurantSchema = z
  .object({
    name: formText().openapi({ type: 'string', description: 'レストラン名' }),
    pic: formFile('写真'),
    genreId: formText().openapi({ type: 'string', description: 'ジャンルID' }),
    isOpen: formBoolean('営業開始フラグ').optional(),
  })
  .openapi('UpdateRestaurantDto');

export const SearchRestaurantsQuerySchema = z.object({
  search_query: z
    .string()
    .optional()
    .openapi({ description: '検索キーワード' }),
});

export const FindMenusQuerySchema = z.object({
  ingredientIds: z
    .union([z.string(), z.array(z.string())])
    .optional()
    .transform((v) => (v === undefined ? [] : Array.isArray(v) ? v : [v]))
    .openapi({
      type: 'array',
      items: { type: 'string' },
      description: 'アレルギー情報のID',
    }),
  restaurantId: z.string().min(1),
});

export const CreateMenuSchema = z
  .object({
    restaurantId: z.string().min(1),
    menus: z.array(
      z
        .object({
          name: z.string(),
          pic: z
            .string()
            .nullish()
            .transform((v) => v ?? undefined)
            .openapi({ type: 'string', format: 'byte', description: '写真' }),
          note: z
            .string()
            .nullish()
            .transform((v) => v ?? undefined)
            .openapi({ type: 'string', description: '備考' }),
          ingredientIds: z.array(z.string()),
        })
        .openapi('PartialMenuDto')
    ),
  })
  .openapi('CreateMenuDto');

export const UpdateMenuSchema = z
  .object({
    name: z.string(),
    pic: formFile('写真'),
    note: formText().openapi({ type: 'string', description: '備考' }),
    // multipart では配列が JSON 文字列で届く
    ingredientIds: z
      .union([z.string(), z.array(z.string())])
      .transform((v, ctx) => {
        if (Array.isArray(v)) return v;
        try {
          const parsed: unknown = JSON.parse(v);
          if (
            Array.isArray(parsed) &&
            parsed.every((x) => typeof x === 'string')
          ) {
            return parsed as string[];
          }
        } catch {
          // 下で検証エラーにする
        }
        ctx.addIssue({
          code: 'custom',
          message: 'ingredientIds は文字列の配列にしてください',
        });
        return z.NEVER;
      })
      .openapi({ type: 'array', items: { type: 'string' } }),
  })
  .openapi('UpdateMenuDto');

/** PDF から取り出した文字1つ分（x,y はページ左下を原点とする座標） */
const TextItemSchema = z.object({
  x: z.number(),
  y: z.number(),
  str: z.string().max(1000),
});

/** ブラウザで抽出した PDF の文字（ページごと）。大きすぎる入力は弾く */
export const ParsePdfSchema = z
  .object({
    pages: z.array(z.array(TextItemSchema).max(20000)).min(1).max(100),
  })
  .openapi('ParsePdfDto');
