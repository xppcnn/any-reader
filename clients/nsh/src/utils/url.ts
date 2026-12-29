export type NormalizeUrlResult =
  | { ok: true; url: string }
  | { ok: false; error: string };

function isPrivateOrLocalIpv4(host: string): boolean {
  const parts = host.split(".");
  if (parts.length !== 4) return false;
  const nums = parts.map((p) => {
    if (!/^\d{1,3}$/.test(p)) return -1;
    const n = Number(p);
    return n >= 0 && n <= 255 ? n : -1;
  });
  if (nums.some((n) => n < 0)) return false;

  const [a, b] = nums;
  if (a === 127) return true; // Loopback 127.0.0.0/8
  if (a === 10) return true; // RFC1918 10.0.0.0/8
  if (a === 192 && b === 168) return true; // RFC1918 192.168.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918 172.16.0.0/12
  if (a === 169 && b === 254) return true; // Link-local 169.254.0.0/16
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT / Tailscale 100.64.0.0/10
  return false;
}

export function isLocalOrPrivateHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    lower === "localhost" ||
    lower === "::1" ||
    lower.endsWith(".localhost") ||
    lower.endsWith(".local")
  ) {
    return true;
  }
  return isPrivateOrLocalIpv4(lower);
}

/**
 * Normalizes a user-supplied Any Reader Worker server URL:
 * - trims whitespace
 * - validates http(s) scheme and forbids embedded credentials / query / hash
 * - enforces HTTPS for public hosts (allows HTTP for localhost / RFC1918 / .local / Tailscale)
 * - strips trailing slashes and accidental trailing `/api` suffix
 */
export function normalizeServerUrl(raw: string): NormalizeUrlResult {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: false, error: "请输入服务器地址" };
  }

  if (!/^https?:\/\//i.test(trimmed)) {
    return {
      ok: false,
      error: "服务器地址需包含 https:// 或 http:// 协议头",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "服务器地址格式无效" };
  }

  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    return { ok: false, error: "仅支持 https:// 或 http:// 协议" };
  }

  if (parsed.username || parsed.password) {
    return { ok: false, error: "服务器地址不能包含内嵌用户名或密码" };
  }

  if (parsed.search || parsed.hash) {
    return { ok: false, error: "请填写服务器根地址，不要包含查询参数或锚点" };
  }

  if (parsed.protocol === "http:" && !isLocalOrPrivateHost(parsed.hostname)) {
    return {
      ok: false,
      error: "公网服务器必须使用 HTTPS（仅 localhost / 局域网 / Tailscale 允许 HTTP）",
    };
  }

  let pathname = parsed.pathname.replace(/\/+$/, "");
  if (/\/api$/i.test(pathname)) {
    pathname = pathname.slice(0, -4).replace(/\/+$/, "");
  }

  return {
    ok: true,
    url: `${parsed.origin}${pathname}`,
  };
}
