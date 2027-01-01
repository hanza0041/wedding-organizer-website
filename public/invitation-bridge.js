// Include this classic script on the separately hosted invitation card.
(() => {
  const script = document.currentScript;
  if (!script) return;
  const scriptUrl = new URL(script.src);
  const planner = scriptUrl.origin;
  const plannerPath = scriptUrl.pathname.replace(/\/invitation-bridge\.js$/, '/');
  const connect = () => {
    let destination = null;
    try {
      const candidate = new URL(new URL(location.href).searchParams.get('rsvp'));
      const token = new URLSearchParams(candidate.hash.slice(1)).get('guest');
      if (candidate.origin === planner && candidate.pathname === plannerPath && ['https:', 'http:'].includes(candidate.protocol) && token && /^[A-Za-z0-9_-]{32}$/.test(token)) destination = candidate.href;
    } catch {}
    document.querySelectorAll('a[data-wedding-rsvp]').forEach(link => {
      link.hidden = !destination;
      if (destination) { link.href = destination; link.rel = 'noopener noreferrer'; }
      else link.removeAttribute('href');
    });
    document.querySelectorAll('[data-wedding-rsvp-status]').forEach(el => { el.textContent = destination ? 'ตอบรับผ่านลิงก์ส่วนตัวของคุณได้ที่ปุ่มนี้' : 'กรุณาเปิดลิงก์การ์ดส่วนตัวที่ได้รับจากคู่บ่าวสาวเพื่อยืนยันร่วมงาน'; });
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', connect, { once: true }); else connect();
})();
