import type { ContentfulStatusCode } from 'hono/utils/http-status';

const STATUS_TEXT: Partial<Record<number, string>> = {
  400: 'Bad Request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not Found',
  422: 'Unprocessable Entity',
  500: 'Internal Server Error',
};

/**
 * HTTP ステータスを持つエラー。
 * レスポンスは NestJS と同じ形（statusCode・message・error）にして、
 * web 側のエラー表示（error.message を読む）を変えずに済むようにする。
 */
export class HttpError extends Error {
  constructor(
    readonly status: ContentfulStatusCode,
    message: string | string[]
  ) {
    super(Array.isArray(message) ? message.join(' / ') : message);
    this.messages = message;
  }

  readonly messages: string | string[];

  toBody() {
    return {
      statusCode: this.status,
      message: this.messages,
      error: STATUS_TEXT[this.status] ?? 'Error',
    };
  }
}

export const notFound = (message: string) => new HttpError(404, message);
export const badRequest = (message: string | string[]) =>
  new HttpError(400, message);
export const unprocessable = (message: string) => new HttpError(422, message);
