// pdfjs-dist の worker を public/ にコピーする（npm run dev / build の前に自動で動く）。
// ブラウザで PDF から文字を取り出すときに /pdf.worker.min.mjs として読み込む。
// node_modules から毎回コピーするので、pdfjs-dist 本体と版がずれない。
import { copyFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const pkgDir = path.dirname(require.resolve('pdfjs-dist/package.json'));

copyFileSync(
  path.join(pkgDir, 'build', 'pdf.worker.min.mjs'),
  path.resolve('public', 'pdf.worker.min.mjs')
);
