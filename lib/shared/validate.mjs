import { createHash } from 'node:crypto';
import { fail } from './errors.mjs';

export const sha256 = value => createHash('sha256').update(value).digest('hex');

export const bangkokDay = (now = new Date()) =>
  now.toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });

export function text(v, label, max = 200, empty = true) {
  if (typeof v !== 'string' || v.length > max || (!empty && !v.trim())) {
    fail(400, `${label}ไม่ถูกต้อง`);
  }
  return v.trim();
}

export function integer(v, min, max, label) {
  return Number.isSafeInteger(v) && v >= min && v <= max
    ? v
    : fail(400, `${label}ไม่ถูกต้อง`);
}

export function dateOnly(value, label = 'วันที่') {
  const v = text(value, label, 10);
  if (
    v &&
    (!/^\d{4}-\d{2}-\d{2}$/.test(v) ||
      !Number.isFinite(+new Date(`${v}T00:00:00Z`)) ||
      new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) !== v)
  ) {
    fail(400, `${label}ไม่ถูกต้อง`);
  }
  return v;
}

export function datetime(v) {
  if (typeof v !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(v)) {
    fail(400, 'วันเวลาไม่ถูกต้อง');
  }
  const d = new Date(`${v}+07:00`);
  if (!Number.isFinite(+d) || new Date(+d + 7 * 3600000).toISOString().slice(0, 16) !== v) {
    fail(400, 'วันเวลาไม่ถูกต้อง');
  }
  return v;
}
