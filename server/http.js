export class HttpError extends Error {
  constructor(status, message, code) {
    super(message);
    this.status = status;
    if (code) this.code = code;
  }
}

export function intParam(value, name) {
  const n = Number(value);
  if (!Number.isInteger(n)) throw new HttpError(400, `${name} must be a whole number`);
  return n;
}

export function optText(value, max = 500) {
  if (value === undefined || value === null) return null;
  const s = String(value).trim();
  return s ? s.slice(0, max) : null;
}
