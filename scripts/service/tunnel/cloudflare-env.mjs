// These settings select/authenticate named tunnels and must not reach Quick Tunnel.
const namedSettings = new Set([
  'TUNNEL_NAME', 'TUNNEL_HOSTNAME', 'TUNNEL_ID', 'TUNNEL_CREDENTIALS',
  'TUNNEL_CRED_FILE', 'TUNNEL_ORIGIN_CERT', 'TUNNEL_TOKEN', 'TUNNEL_TOKEN_FILE',
  'CLOUDFLARE_TUNNEL_TOKEN', 'CF_CONFIG',
]);

export function quickTunnelEnv(env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !namedSettings.has(key.toUpperCase())));
}

export function shareTunnelMode(env = process.env, hasLocalConfig = false) {
  const hasNamed = Boolean((env.CLOUDFLARE_TUNNEL_TOKEN || '').trim() || hasLocalConfig);
  const hostname = (env.TUNNEL_HOSTNAME || '').trim();
  return hasNamed && hostname && hostname !== 'wedding.example.com' ? 'named' : 'quick';
}
