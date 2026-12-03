import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata.google",
]);

const MAX_PROXY_REDIRECTS = 5;

export function normalizeProxyHostname(hostname: string): string {
  let host = hostname.trim().toLowerCase();
  if (host.startsWith("[") && host.endsWith("]")) {
    host = host.slice(1, -1);
  }
  const zoneIndex = host.indexOf("%");
  if (zoneIndex !== -1) {
    host = host.slice(0, zoneIndex);
  }
  return host;
}

export function isPrivateOrLocalIpAddress(ip: string): boolean {
  const normalized = normalizeProxyHostname(ip);
  const version = isIP(normalized);

  if (version === 4) {
    const parts = normalized.split(".").map(Number);
    if (parts.length !== 4 || parts.some(part => Number.isNaN(part))) {
      return true;
    }
    const a = parts[0]!;
    const b = parts[1]!;
    if (a === 0) return true;
    if (a === 10) return true;
    if (a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }

  if (version === 6) {
    if (normalized === "::" || normalized === "::1") {
      return true;
    }
    if (
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("fe8") ||
      normalized.startsWith("fe9") ||
      normalized.startsWith("fea") ||
      normalized.startsWith("feb")
    ) {
      return true;
    }
    if (normalized.startsWith("::ffff:")) {
      const mapped = normalized.slice("::ffff:".length);
      if (isIP(mapped) === 4) {
        return isPrivateOrLocalIpAddress(mapped);
      }
    }
    return false;
  }

  return false;
}

export function isBlockedProxyHostname(hostname: string): boolean {
  const host = normalizeProxyHostname(hostname);
  if (BLOCKED_HOSTNAMES.has(host)) {
    return true;
  }
  if (
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".intranet") ||
    host.endsWith(".lan")
  ) {
    return true;
  }
  if (isIP(host) !== 0) {
    return isPrivateOrLocalIpAddress(host);
  }
  return false;
}

export class UnsafeOutboundUrlError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsafeOutboundUrlError";
  }
}

/**
 * Validate an http(s) URL for outbound proxying: reject credentials,
 * blocked hostnames, literal private IPs, and DNS results that resolve
 * to private/link-local/metadata addresses. Returns a reconstructed
 * href so callers do not pass the raw user string to fetch.
 */
export async function assertSafeOutboundProxyUrl(
  rawUrl: string,
): Promise<string> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new UnsafeOutboundUrlError("Invalid stream url");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new UnsafeOutboundUrlError("Only http(s) stream urls allowed");
  }
  if (parsed.username || parsed.password) {
    throw new UnsafeOutboundUrlError("Stream url must not include credentials");
  }
  if (isBlockedProxyHostname(parsed.hostname)) {
    throw new UnsafeOutboundUrlError("Stream url host is not allowed");
  }

  const host = normalizeProxyHostname(parsed.hostname);
  if (isIP(host) === 0) {
    let addresses: Array<{ address: string }>;
    try {
      addresses = await lookup(host, { all: true, verbatim: true });
    } catch {
      throw new UnsafeOutboundUrlError("Stream url host could not be resolved");
    }
    if (addresses.length === 0) {
      throw new UnsafeOutboundUrlError("Stream url host could not be resolved");
    }
    for (const { address } of addresses) {
      if (isPrivateOrLocalIpAddress(address)) {
        throw new UnsafeOutboundUrlError(
          "Stream url host resolves to a private address",
        );
      }
    }
  }

  return `${parsed.protocol}//${parsed.host}${parsed.pathname}${parsed.search}`;
}

export async function fetchSafeOutboundUrl(
  rawUrl: string,
  init: RequestInit = {},
): Promise<Response> {
  let currentUrl = await assertSafeOutboundProxyUrl(rawUrl);
  const headers = init.headers;
  const method = init.method ?? "GET";

  for (let hop = 0; hop <= MAX_PROXY_REDIRECTS; hop++) {
    const response = await fetch(currentUrl, {
      method,
      headers,
      redirect: "manual",
    });

    if (response.status < 300 || response.status >= 400) {
      return response;
    }

    const location = response.headers.get("location");
    if (!location) {
      return response;
    }

    const nextRaw = new URL(location, currentUrl).href;
    currentUrl = await assertSafeOutboundProxyUrl(nextRaw);
  }

  throw new UnsafeOutboundUrlError("Too many redirects");
}
