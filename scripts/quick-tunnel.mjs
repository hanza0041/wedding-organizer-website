import { quickTunnelEnv } from './cloudflare-env.mjs';

// Attach only to an existing wedding-planner server; never start/own the app.
export async function assertLocalApp({ origin, fetchImpl = fetch }) {
  try {
    const response = await fetchImpl(`${origin}/api/health`, { signal: AbortSignal.timeout(2000), redirect: 'error' });
    const health = await response.json();
    if (!response.ok || health.ok !== true) throw new Error('Unhealthy server');
    if (health.service !== 'everafter') {
      // Older running versions did not identify themselves in /api/health.
      if (health.service) throw new Error('Different service');
      const preview = await fetchImpl(`${origin}/api/preview`, { signal: AbortSignal.timeout(2000), redirect: 'error' });
      const data = await preview.json();
      if (!preview.ok || !Array.isArray(data.tasks) || !data.topics?.some(t => t.id === 'vision') || !data.room?.weddingDate) throw new Error('Different service');
    }
  } catch {
    throw new Error(`ยังไม่พบแอปงานแต่งที่พร้อมใช้งานบน ${origin} ให้เปิด make start หรือ make server ก่อน แล้วรัน make share ในอีกเทอร์มินัล`);
  }
}

export async function openQuickTunnel({ origin, env, start, fetchImpl = fetch, log = console.log }) {
  await assertLocalApp({ origin, fetchImpl });
  log(`แชร์แอปที่ ${origin} — หยุด Tunnel ด้วย make tunnel-stop แอป localhost จะยังทำงานต่อ`);
  log('Quick Tunnel จะได้ URL ใหม่ทุกครั้งที่เปิด กรุณาแก้ LINE Webhook URL หากใช้การเชื่อมต่อ LINE');
  return start('cloudflared', ['tunnel', '--no-autoupdate', '--url', origin], quickTunnelEnv(env));
}
