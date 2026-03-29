export interface Ok<T> {
  success: true;
  data: T;
}

export interface Err {
  success: false;
  error: {
    code: string;
    message: string;
  };
}

export type Result<T> = Ok<T> | Err;

/** 构造成功结果 */
export function ok<T>(data: T): Ok<T> {
  return { success: true, data };
}

/** 构造失败结果 */
export function err(code: string, message: string): Err {
  return { success: false, error: { code, message } };
}
