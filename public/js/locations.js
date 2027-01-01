export const weddingPlace = room => ({ name: room.venue || '', address: room.venueAddress || '', mapUrl: room.venueMapUrl || '' });
export const taskPlace = task => ({ name: task.location || '', address: task.locationAddress || '', mapUrl: task.mapUrl || '' });
export const placeLabel = place => [place.name, place.address].filter(Boolean).join(' · ');

export function isGoogleMapsUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return false;
    if (url.hostname === 'maps.app.goo.gl') return url.pathname.length > 1;
    if (url.hostname === 'goo.gl') return url.pathname.startsWith('/maps/');
    if (url.hostname === 'maps.google.com' || url.hostname === 'maps.google.co.th') return true;
    return ['google.com', 'www.google.com', 'google.co.th', 'www.google.co.th'].includes(url.hostname) && /^\/maps(?:\/|$)/.test(url.pathname);
  } catch { return false; }
}

export function mapUrls(place) {
  const query = placeLabel(place);
  const saved = isGoogleMapsUrl(place.mapUrl) ? place.mapUrl : '';
  const build = (path, key) => {
    let value = '';
    const prefix = `https://www.google.com/maps/${path}/?`;
    for (const char of query) {
      if ((prefix + new URLSearchParams({ api: '1', [key]: value + char })).length > 2048) break;
      value += char;
    }
    return query ? prefix + new URLSearchParams({ api: '1', [key]: value }) : '';
  };
  return {
    search: saved || build('search', 'query'),
    directions: build('dir', 'destination'),
  };
}
