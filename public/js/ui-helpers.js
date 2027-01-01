export const esc = (s = '') =>
  String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const iconPaths = {
  heart: 'M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8L12 21l8.8-8.6a5.5 5.5 0 0 0 0-7.8Z',
  home: 'm3 10 9-7 9 7v10H3Zm6 10v-7h6v7',
  check: 'm5 12 4 4L19 6',
  checklist: 'M9 5h12M9 12h12M9 19h12M3 5l1 1 2-2M3 12l1 1 2-2M3 19l1 1 2-2',
  calendar: 'M5 5h14a2 2 0 0 1 2 2v13H3V7a2 2 0 0 1 2-2ZM7 3v4m10-4v4M3 10h18m-13 4h2m4 0h2m-8 3h2',
  chat: 'M21 11a9 9 0 0 1-9 9 10 10 0 0 1-4-.9L3 21l1.9-5A9 9 0 1 1 21 11ZM8 10h8m-8 4h5',
  book: 'M12 5c-3-2-7-2-10-1v15c4-1 7-1 10 1 3-2 6-2 10-1V4c-3-1-7-1-10 1Zm0 0v15',
  settings: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8ZM9 3h6l1 3 3 1 2 5-2 4-3 1-1 4H9l-1-4-3-1-2-4 2-5 3-1Z',
  arrow: 'M5 12h14m-5-5 5 5-5 5',
  chevron: 'm9 5 7 7-7 7',
  left: 'm15 5-7 7 7 7',
  plus: 'M12 5v14M5 12h14',
  users: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2m20 0v-2a4 4 0 0 0-3-3.9M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm8-7.9a4 4 0 0 1 0 7.8',
  wallet: 'M20 7V4H5a3 3 0 0 0 0 6h16v10H5a3 3 0 0 1-3-3V7m19 6h-6v4h6m-3-2h.01',
  building: 'M3 21h18M5 21V9l7-6 7 6v12M9 21v-6h6v6M9 10h.01M15 10h.01',
  sparkles: 'm12 3 2.4 6.6L21 12l-6.6 2.4L12 21l-2.4-6.6L3 12l6.6-2.4Zm8-2v4m-2-2h4',
  flower: 'M12 10C3-1 1 12 10 12 0 21 14 24 12 14c9 10 17-2 2-2 12-7-1-16-2-2ZM12 14v9m0-4c4-6 8-3 0 3',
  camera: 'M3 7h4l2-3h6l2 3h4v13H3ZM12 10a4 4 0 1 0 0 8 4 4 0 0 0 0-8Z',
  clock: 'M12 8v5l3 2M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0Z',
  link: 'm10 13 4-4m-6 6-1 1a4 4 0 0 1-6-6l5-5a4 4 0 0 1 6 0m0 14a4 4 0 0 0 6 0l5-5a4 4 0 0 0-6-6l-1 1',
  search: 'M21 21l-5-5M18 10a8 8 0 1 1-16 0 8 8 0 0 1 16 0Z',
  edit: 'm15 4 5 5M4 20l5-1L21 7l-5-5L4 14Z',
  close: 'm6 6 12 12M6 18 18 6',
  send: 'm22 2-7 20-4-9-9-4Zm0 0L11 13',
  pin: 'm16 3 5 5-5 2-2 6-3-3-6 8 4-10-3-3 6-2Z',
  download: 'M12 3v12m-5-5 5 5 5-5M3 16v5h18v-5',
  menu: 'M4 6h16M4 12h16M4 18h16',
};

export const icon = name =>
  `<svg class="ico" viewBox="0 0 24 24" aria-hidden="true"><path d="${iconPaths[name] || iconPaths.heart}"/></svg>`;

export const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });

export const fmt = (value, options = {}) =>
  new Intl.DateTimeFormat('th-TH', { day: 'numeric', month: 'short', timeZone: 'Asia/Bangkok', ...options }).format(
    new Date(value.length === 10 ? `${value}T12:00:00+07:00` : /Z$|\+\d\d:\d\d$/.test(value) ? value : `${value}+07:00`)
  );

export const money = v => new Intl.NumberFormat('th-TH', { maximumFractionDigits: 2 }).format(v);

const bahtFormatter = new Intl.NumberFormat('th-TH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const baht = amountCents => bahtFormatter.format(amountCents / 100);

export function cents(value) {
  if (!/^\d+(?:\.\d{1,2})?$/.test(value)) throw new Error('กรุณาใส่จำนวนเงินไม่เกิน 2 ตำแหน่งทศนิยม');
  const [whole, fraction = ''] = value.split('.');
  const result = Number(whole) * 100 + Number(fraction.padEnd(2, '0'));
  if (!Number.isSafeInteger(result) || result > 1e12) throw new Error('จำนวนเงินมากเกินไป');
  return result;
}

export function modalMarkup(title, subtitle, content) {
  return `<div class="modal-head"><div><h2 id="modal-title">${esc(title)}</h2><p>${esc(subtitle)}</p></div><button type="button" class="icon-btn" data-modal-action="close" aria-label="ปิดหน้าต่าง">${icon('close')}</button></div><div class="modal-body">${content}</div>`;
}

export const appBase = (() => {
  try {
    if (typeof location !== 'undefined' && location.pathname) {
      return location.pathname.replace(/\/index\.html$/i, '').replace(/\/+$/, '');
    }
  } catch {}
  return '';
})();
export const homePath = () => `${appBase}/`;
export const apiUrl = path => `${appBase}/api/${String(path).replace(/^\/+/, '')}`;
export const assetUrl = path => `${appBase}/${String(path).replace(/^\/+/, '')}`;
export const appOrigin = () => `${typeof location !== 'undefined' ? location.origin : ''}${appBase}`;
