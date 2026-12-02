/** PDFから抽出したテキスト片(x,yはページ左下原点の座標) */
export type TextItem = { x: number; y: number; str: string };

/** pdfjs の getTextContent() が返す項目のうち、使う部分 */
type PdfjsTextItem = { str?: string; transform?: number[] };

/**
 * pdfjs のテキスト項目を、API に送る TextItem に変換する。
 * 空白だけの項目は捨てる（server の pdf-parse.service.ts と同じ扱い）。
 */
export const toTextItems = (items: readonly unknown[]): TextItem[] =>
  items.flatMap((item) => {
    const { str, transform } = item as PdfjsTextItem;
    const text = (str ?? '').trim();
    if (!text || !transform) return [];
    return [{ x: transform[4], y: transform[5], str: text }];
  });

/** API のエラーと同じ形で投げ、画面のエラー表示（error.message）にそのまま出す */
const unreadable = () => ({
  error: {
    message:
      'PDFの読み込みに失敗しました。壊れているか対応していない形式の可能性があります。',
  },
});

/**
 * ブラウザで PDF からページごとにテキスト片を取り出す。
 * ページ間でY座標が重複するため、ページ単位で分けて API に送る。
 * Workers の CPU 時間の制限があるので、この処理は API ではなくブラウザで行う。
 */
export const extractTextItemsByPage = async (
  file: File
): Promise<TextItem[][]> => {
  // pdfjs は大きいので、PDF の取り込みを使うときだけ読み込む
  const pdfjs = await import('pdfjs-dist');
  pdfjs.GlobalWorkerOptions.workerSrc = '/pdf.worker.min.mjs';

  const task = pdfjs.getDocument({ data: await file.arrayBuffer() });
  try {
    let doc;
    try {
      doc = await task.promise;
    } catch {
      throw unreadable();
    }

    const pages: TextItem[][] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const page = await doc.getPage(p);
      const content = await page.getTextContent();
      pages.push(toTextItems(content.items));
    }
    return pages;
  } finally {
    // worker とメモリを解放する
    await task.destroy();
  }
};
