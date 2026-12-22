/**
 * Cloudflare Workers cannot pin the destination IP of fetch(). Until outbound
 * fetching goes through a resolver/egress boundary that checks every hop, the
 * security boundary is an operator-controlled exact-host allowlist.
 */
const DOMAIN = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

function isIPv4(host: string): boolean {
  return /^(?:\d{1,3}\.){3}\d{1,3}$/.test(host);
}

function validHost(host: string): boolean {
  return host.endsWith('.') || isIPv4(host) ? false : DOMAIN.test(host);
}

export function allowedHosts(value: string | undefined): Set<string> {
  const hosts = new Set<string>();
  for (const raw of (value ?? '').split(',')) {
    const host = raw.trim().toLowerCase();
    if (validHost(host) && !host.startsWith('localhost.')) hosts.add(host);
  }
  return hosts;
}

/** Validates the next request/redirect target before fetch can see it. */
export function checkedTarget(input: string | URL, base: URL | undefined, allowlist: Set<string>): URL {
  let url: URL;
  try { url = input instanceof URL ? new URL(input.href) : new URL(input, base); }
  catch { throw new Error('目标网址格式无效'); }
  url.hash = '';
  if (url.protocol !== 'https:') throw new Error('仅允许 HTTPS 出站请求');
  if (url.port || url.username || url.password) throw new Error('目标网址端口或凭据不允许');
  if (!validHost(url.hostname)) throw new Error('目标主机格式不允许');
  if (!allowlist.has(url.hostname)) throw new Error('该域名尚未加入自动抓取允许列表，已仅保存链接');
  return url;
}
