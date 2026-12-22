/**
 * Outbound fetch policy for web clipping:
 * - Empty CLIP_ALLOWED_HOSTS -> deny-all (fail-closed emergency shutoff)
 * - "*" -> public HTTPS web mode + hostname DoH private/reserved IP pre-check (fail-closed)
 * - Comma-separated hosts -> strict exact-host allowlist (skips DoH)
 */
const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
const BLOCKED_SUFFIXES = ['.localhost', '.local', '.internal', '.arpa', '.home.arpa'];

export class PermanentClipError extends Error {
  readonly permanent = true;
  constructor(message: string) {
    super(message);
    this.name = 'PermanentClipError';
  }
}

export function isPermanentClipError(error: unknown): boolean {
  return error instanceof PermanentClipError || Boolean((error as { permanent?: boolean } | null)?.permanent);
}

export type ClipPolicyMode = 'deny' | 'public' | 'allowlist';

export interface ClipPolicy {
  mode: ClipPolicyMode;
  hosts: Set<string>;
}

function isIPv4Literal(host: string): boolean {
  return /^(?:\d{1,3}\.){3}\d{1,3}$/.test(host);
}

function validHost(host: string): boolean {
  const lower = host.toLowerCase();
  if (!lower || lower.endsWith('.') || isIPv4Literal(lower)) return false;
  if (lower === 'localhost' || lower.startsWith('localhost.')) return false;
  if (BLOCKED_SUFFIXES.some((suffix) => lower.endsWith(suffix))) return false;
  return DOMAIN.test(lower);
}

export function allowedHosts(value: string | undefined): Set<string> {
  const hosts = new Set<string>();
  for (const raw of (value ?? '').split(',')) {
    const host = raw.trim().toLowerCase();
    if (validHost(host)) hosts.add(host);
  }
  return hosts;
}

export function parseClipPolicy(value: string | undefined): ClipPolicy {
  const raw = (value ?? '').trim();
  if (!raw) return { mode: 'deny', hosts: new Set() };
  const parts = raw.split(',').map((s) => s.trim()).filter(Boolean);
  if (parts.includes('*')) return { mode: 'public', hosts: new Set() };
  const hosts = allowedHosts(raw);
  return hosts.size > 0 ? { mode: 'allowlist', hosts } : { mode: 'deny', hosts };
}

/** Validates the next request/redirect target before fetch can see it. */
export function checkedTarget(
  input: string | URL,
  base: URL | undefined,
  policyOrHosts: ClipPolicy | Set<string>,
): URL {
  let url: URL;
  try { url = input instanceof URL ? new URL(input.href) : new URL(input, base); }
  catch { throw new PermanentClipError('目标网址格式无效'); }
  url.hash = '';
  if (url.protocol !== 'https:') throw new PermanentClipError('仅允许 HTTPS 出站请求');
  if (url.port || url.username || url.password) throw new PermanentClipError('目标网址端口或凭据不允许');
  if (!validHost(url.hostname)) throw new PermanentClipError('目标主机格式不允许');

  const policy: ClipPolicy = policyOrHosts instanceof Set
    ? (policyOrHosts.size > 0 ? { mode: 'allowlist', hosts: policyOrHosts } : { mode: 'deny', hosts: policyOrHosts })
    : policyOrHosts;

  if (policy.mode === 'deny') {
    throw new PermanentClipError('该域名尚未加入自动抓取允许列表，已仅保存链接');
  }
  if (policy.mode === 'allowlist' && !policy.hosts.has(url.hostname)) {
    throw new PermanentClipError('该域名尚未加入自动抓取允许列表，已仅保存链接');
  }
  return url;
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(ip.trim());
  if (!match) return null;
  const octets = [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4])] as [number, number, number, number];
  if (octets.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return null;
  return octets;
}

function isPrivateIpv4Octets([a, b, c]: [number, number, number, number]): boolean {
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // link-local
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918
  if (a === 192 && b === 168) return true; // RFC1918
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return true; // 192.0.0.0/24, TEST-NET-1
  if (a === 198 && (b === 18 || b === 19)) return true; // benchmarking
  if (a === 198 && b === 51 && c === 100) return true; // TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true; // TEST-NET-3
  if (a >= 224) return true; // multicast & reserved
  return false;
}

function parseIpv6Groups(raw: string): number[] | null {
  let ip = raw.trim().toLowerCase();
  if (ip.startsWith('[') && ip.endsWith(']')) ip = ip.slice(1, -1);
  if (!ip.includes(':')) return null;

  // Convert trailing dotted IPv4 (e.g. ::ffff:127.0.0.1) to two 16-bit hex groups.
  const lastColon = ip.lastIndexOf(':');
  const tail = ip.slice(lastColon + 1);
  if (tail.includes('.')) {
    const v4 = parseIpv4Octets(tail);
    if (!v4) return null;
    const hi = ((v4[0] << 8) | v4[1]).toString(16);
    const lo = ((v4[2] << 8) | v4[3]).toString(16);
    ip = `${ip.slice(0, lastColon + 1)}${hi}:${lo}`;
  }

  const parts = ip.split('::');
  if (parts.length > 2) return null;
  const left = parts[0] ? parts[0].split(':') : [];
  const right = parts.length === 2 && parts[1] ? parts[1].split(':') : [];
  const missing = parts.length === 2 ? 8 - (left.length + right.length) : 0;
  if (missing < 0 || (parts.length === 1 && left.length !== 8)) return null;

  const full = [...left, ...Array<string>(missing).fill('0'), ...right];
  if (full.length !== 8) return null;
  const groups: number[] = [];
  for (const part of full) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    groups.push(parseInt(part, 16));
  }
  return groups;
}

/** True for any IPv4 or IPv6 address that is private, loopback, link-local, CGNAT, multicast, documentation, or reserved. */
export function isPrivateOrReservedIp(ip: string): boolean {
  const v4 = parseIpv4Octets(ip);
  if (v4) return isPrivateIpv4Octets(v4);

  const g = parseIpv6Groups(ip);
  if (!g) return true; // fail-closed on unparseable IP

  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = g;
  const isAllZero = g.every((x) => x === 0);
  if (isAllZero) return true; // ::
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && g7 === 1) return true; // ::1
  if ((g0 & 0xfe00) === 0xfc00) return true; // fc00::/7 ULA
  if ((g0 & 0xffc0) === 0xfe80) return true; // fe80::/10 link-local
  if ((g0 & 0xffc0) === 0xfec0) return true; // fec0::/10 deprecated site-local
  if ((g0 & 0xff00) === 0xff00) return true; // ff00::/8 multicast
  if (g0 === 0x2001 && g1 === 0x0db8) return true; // 2001:db8::/32 documentation
  if (g0 === 0x2001 && g1 === 0x0000) return true; // 2001::/32 Teredo
  if (g0 === 0x2002) return true; // 2002::/16 6to4
  if (g0 === 0x0100 && g1 === 0 && g2 === 0 && g3 === 0) return true; // discard prefix
  if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0x0001) return true; // 64:ff9b:1::/48 local-use NAT64

  // IPv4-mapped ::ffff:0:0/96, IPv4-translated ::ffff:0:0:0/96, IPv4-compatible ::/96, or NAT64 64:ff9b::/96
  const isV4Mapped = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0xffff || g5 === 0);
  const isV4Translated = g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0xffff && g5 === 0;
  const isNat64 = g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0;
  if (isV4Mapped || isV4Translated || isNat64) {
    const octets: [number, number, number, number] = [(g6 >> 8) & 0xff, g6 & 0xff, (g7 >> 8) & 0xff, g7 & 0xff];
    return isPrivateIpv4Octets(octets);
  }
  return false;
}

interface DohAnswer {
  type?: number;
  data?: string;
}

interface DohResponse {
  Status?: number;
  Answer?: DohAnswer[];
}

const DOH_ENDPOINTS = [
  'https://cloudflare-dns.com/dns-query',
  'https://dns.google/resolve',
] as const;

export interface SubrequestBudget {
  used: number;
  limit: number;
}

async function queryDohRecord(
  hostname: string,
  rrType: 'A' | 'AAAA',
  fetcher: typeof fetch,
  budget?: SubrequestBudget,
): Promise<{ ok: boolean; ips: string[] }> {
  const expectedType = rrType === 'A' ? 1 : 28;
  for (const endpoint of DOH_ENDPOINTS) {
    if (budget) budget.used += 1;
    try {
      const url = `${endpoint}?name=${encodeURIComponent(hostname)}&type=${rrType}`;
      const res = await fetcher(url, {
        headers: { Accept: 'application/dns-json' },
        signal: AbortSignal.timeout(3000),
      });
      if (!res.ok) continue;
      const json = (await res.json()) as DohResponse;
      if (typeof json.Status !== 'number') continue;
      if (json.Status === 3) return { ok: true, ips: [] }; // NXDOMAIN
      if (json.Status !== 0) continue;
      const ips = (json.Answer ?? [])
        .filter((a) => a.type === expectedType && typeof a.data === 'string')
        .map((a) => a.data!.trim());
      return { ok: true, ips };
    } catch {
      // try fallback DoH endpoint
    }
  }
  return { ok: false, ips: [] };
}

/**
 * Verifies via hostname-based DoH (cloudflare-dns.com primary, dns.google fallback)
 * that a hostname resolves exclusively to public IPs. Fails closed when DoH is unreachable.
 */
export async function assertPublicHostname(
  hostname: string,
  cache?: Map<string, boolean>,
  fetcher: typeof fetch = fetch,
  budget?: SubrequestBudget,
): Promise<void> {
  const key = hostname.toLowerCase();
  if (cache?.get(key) === true) return;

  const [aRes, aaaaRes] = await Promise.all([
    queryDohRecord(key, 'A', fetcher, budget),
    queryDohRecord(key, 'AAAA', fetcher, budget),
  ]);

  if (!aRes.ok || !aaaaRes.ok) {
    throw new Error('域名解析校验失败，请稍后重试');
  }
  const allIps = [...aRes.ips, ...aaaaRes.ips];
  if (allIps.length === 0) {
    throw new PermanentClipError('目标域名无法解析到公网地址，已拒绝抓取');
  }
  for (const ip of allIps) {
    if (isPrivateOrReservedIp(ip)) {
      throw new PermanentClipError('目标地址指向受限网络，已拒绝抓取');
    }
  }
  cache?.set(key, true);
}
