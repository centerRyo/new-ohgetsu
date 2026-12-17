import { describe, expect, it } from 'vitest';
import { toTextItems } from './extract';

describe('toTextItems', () => {
  it('pdfjs の項目から座標と文字を取り出す', () => {
    expect(
      toTextItems([{ str: ' 卵 ', transform: [1, 0, 0, 1, 120.5, 300] }])
    ).toEqual([{ x: 120.5, y: 300, str: '卵' }]);
  });

  it('空白だけの項目や、座標のない項目（マーク付きの内容など）は捨てる', () => {
    expect(
      toTextItems([
        { str: '  ', transform: [1, 0, 0, 1, 0, 0] },
        { type: 'beginMarkedContent' },
      ])
    ).toEqual([]);
  });
});
