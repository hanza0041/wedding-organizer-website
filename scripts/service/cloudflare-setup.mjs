#!/usr/bin/env node

import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadEnv } from './line-notify.mjs';
import { isApexDomain, normalizeDomain, normalizePath } from './service-manager.mjs';

function runInteractive(cmd, args) {
  const result = spawnSync(cmd, args, { stdio: 'inherit', windowsHide: false });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`คำสั่ง "${cmd} ${args.join(' ')}" ทำงานไม่สำเร็จ (exit ${result.status})`);
  }
}

function isDeletedTunnel(item) {
  return Boolean(item?.deleted_at) && !String(item.deleted_at).startsWith('0001-01-01');
}

function listTunnels() {
  try {
    const out = execFileSync('cloudflared', ['tunnel', 'list', '--output', 'json'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const start = out.indexOf('[');
    const end = out.lastIndexOf(']');
    if (start === -1 || end === -1) return [];
    const parsed = JSON.parse(out.slice(start, end + 1));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

try {
  try {
    execFileSync('cloudflared', ['--version'], { stdio: 'ignore' });
  } catch {
    throw new Error('ไม่พบคำสั่ง cloudflared ใน PATH กรุณาติดตั้ง cloudflared ก่อน');
  }

  const env = await loadEnv();
  const domain = normalizeDomain(process.env.CLOUDFLARE_DOMAIN || env.CLOUDFLARE_DOMAIN || process.env.TUNNEL_HOSTNAME || env.TUNNEL_HOSTNAME);
  const urlPath = normalizePath(process.env.CLOUDFLARE_PATH ?? env.CLOUDFLARE_PATH ?? process.env.APP_BASE_PATH ?? env.APP_BASE_PATH ?? '/organizeWedding');
  const tunnelName = (process.env.CLOUDFLARE_TUNNEL_NAME || env.CLOUDFLARE_TUNNEL_NAME || 'wedding').trim();
  const cfDir = path.join(os.homedir(), '.cloudflared');
  const certPath = path.join(cfDir, 'cert.pem');

  console.log(`\n🌐 ตั้งค่า Cloudflare Tunnel สำหรับ: https://${domain}${urlPath} (tunnel: ${tunnelName})\n`);

  if (!existsSync(certPath)) {
    console.log(`1/3 เปิดเบราว์เซอร์เพื่อเข้าสู่ระบบ Cloudflare และอนุญาตโดเมน ${domain} ...`);
    runInteractive('cloudflared', ['tunnel', 'login']);
    if (!existsSync(certPath)) {
      throw new Error(`ยังไม่พบไฟล์ ${certPath} หลังล็อกอิน กรุณาลองใหม่อีกครั้ง`);
    }
  } else {
    console.log(`1/3 พบสิทธิ์ Cloudflare แล้ว (${certPath})`);
  }

  let tunnels = listTunnels();
  let tunnel = tunnels.find(item => item.name === tunnelName && !isDeletedTunnel(item));
  if (!tunnel) {
    console.log(`2/3 สร้าง Cloudflare Tunnel ชื่อ "${tunnelName}" ...`);
    runInteractive('cloudflared', ['tunnel', 'create', tunnelName]);
    tunnels = listTunnels();
    tunnel = tunnels.find(item => item.name === tunnelName && !isDeletedTunnel(item));
  } else {
    console.log(`2/3 พบ Tunnel "${tunnelName}" อยู่แล้ว (${tunnel.id})`);
  }

  if (!tunnel?.id) {
    throw new Error(`ไม่พบข้อมูล Tunnel "${tunnelName}" หลังสร้าง`);
  }

  const credPath = path.join(cfDir, `${tunnel.id}.json`);
  if (!existsSync(credPath)) {
    throw new Error(
      `พบ Tunnel "${tunnelName}" ในบัญชี Cloudflare แต่ไม่พบไฟล์ credentials ในเครื่องนี้ (${credPath})\n` +
      `วิธีแก้: เปลี่ยน CLOUDFLARE_TUNNEL_NAME ในไฟล์ .env เป็นชื่อใหม่ หรือใส่ CLOUDFLARE_TUNNEL_TOKEN จาก Cloudflare Zero Trust Dashboard`,
    );
  }

  const hostnames = isApexDomain(domain) ? [domain, `www.${domain}`] : [domain];
  console.log(`3/3 ผูก DNS (${hostnames.join(', ')}) ชี้มาที่ Tunnel "${tunnelName}" ...`);
  for (const host of hostnames) {
    runInteractive('cloudflared', ['tunnel', 'route', 'dns', '--overwrite-dns', tunnelName, host]);
  }

  console.log('\n✅ ตั้งค่าโดเมนเสร็จเรียบร้อยแล้ว!');
  console.log(`   URL หลัก: https://${domain}${urlPath}`);
  if (isApexDomain(domain)) {
    console.log(`   URL สำรอง: https://www.${domain}${urlPath}`);
  }
  console.log('\nขั้นตอนต่อไป: รัน "make start" เพื่อเปิดระบบและแชร์โดเมนได้ทันที\n');
} catch (error) {
  console.error(`\n❌ ${error.message}\n`);
  process.exitCode = 1;
}
