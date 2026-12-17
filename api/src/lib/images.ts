/** 画像の保存先。本番は R2、テストでは差し替える */
export interface ImageStore {
  /** 画像を保存し、公開 URL を返す */
  upload(args: {
    body: ArrayBuffer | Uint8Array;
    contentType: string;
    folder: string;
  }): Promise<string>;
}

/**
 * キーの付け方はさくらのオブジェクトストレージのときと同じ（<folder>/<ms>-<乱数>）。
 * 既存の画像はキーを変えずに R2 に移すので、新旧で形がそろう。
 */
export const buildImageKey = (folder: string) =>
  `${folder}${folder ? '/' : ''}${Date.now()}-${Math.round(Math.random() * 1e9)}`;

export const createR2ImageStore = (
  bucket: R2Bucket,
  publicUrl: string
): ImageStore => ({
  async upload({ body, contentType, folder }) {
    const key = buildImageKey(folder);
    await bucket.put(key, body, { httpMetadata: { contentType } });
    return `${publicUrl.replace(/\/$/, '')}/${key}`;
  },
});

/** data URL（data:image/png;base64,....）を中身と Content-Type に分ける */
export const decodeDataUrl = (
  dataUrl: string
): { body: Uint8Array; contentType: string } => {
  const base64 = dataUrl.split(';base64,').pop() ?? '';
  const contentType = dataUrl.startsWith('data:')
    ? dataUrl.substring(5, dataUrl.indexOf(';'))
    : 'application/octet-stream';
  const binary = atob(base64);
  const body = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) body[i] = binary.charCodeAt(i);
  return { body, contentType };
};
