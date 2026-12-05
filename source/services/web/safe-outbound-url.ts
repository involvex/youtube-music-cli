import { lookup } from "node:dns/promises";
import type { IncomingMessage } from "node:http";
import type { RequestOptions } from "node:https";
import { isIP } from "node:net";
import type { Readable } from "node:stream";

type DnsLookupResult = {
  address: string;
  family: number;
};

const BLOCKED_HOSTNAMES = new Set([
  "localhost",
  "metadata.google.internal",
  "metadata.google",
]);

const MAX_PROXY_REDIRECTS = 5;

function expandIpv6Hextets(ip: string): string[] | null {
  const normalized = normalizeProxyHostname(ip);
  if (isIP(normalized) !== 6) {
    return null;
  }
  if (normalized.includes(".")) {
    const v4Tail = normalized.slice(normalized.lastIndexOf(":") + 1);
    if (isIP(v4Tail) === 4) {
      const prefix = normalized.slice(0, normalized.lastIndexOf(":"));
      const v4Parts = v4Tail.split(".").map(part => Number(part).toString(16));
      const hi = `${v4Parts[0]}${v4Parts[1]}`.padStart(4, "0");
      const lo = `${v4Parts[2]}${v4Parts[3]}`.padStart(4, "0");
      return expandIpv6Hextets(`${prefix}:${hi}:${lo}`);
    }
  }
  const [headPart, tailPart] = normalized.includes("::")
    ? normalized.split("::", 2)
    : [normalized, ""];
  const head = headPart ? headPart.split(":").filter(Boolean) : [];
  const tail = tailPart ? tailPart.split(":").filter(Boolean) : [];
  if (!normalized.includes("::")) {
    if (head.length !== 8) return null;
    return head.map(part => part.padStart(4, "0"));
  }
  const missing = 8 - head.length - tail.length;
  if (missing < 0) return null;
  const full = [
    ...head,
    ...Array.from({ length: missing }, () => "0"),
    ...tail,
  ];
  if (full.length !== 8) return null;
  return full.map(part => part.padStart(4, "0"));
}

function hextetsToIpv4(high: string, low: string): string {
  const highValue = Number.parseInt(high, 16);
  const lowValue = Number.parseInt(low, 16);
  const value = (highValue << 16) | lowValue;
  return [
    (value >>> 24) & 255,
    (value >>> 16) & 255,
    (value >>> 8) & 255,
    value & 255,
  ].join(".");
}

export function extractEmbeddedIpv4(ip: string): string | null {
  const normalized = normalizeProxyHostname(ip);
  const version = isIP(normalized);
  if (version !== 6) return null;
  if (
    normalized.startsWith("::") &&
    !normalized.startsWith("::ffff:") &&
    normalized.includes(".")
  ) {
    const v4Compatible = normalized.slice(2);
    if (isIP(v4Compatible) === 4) {
      return v4Compatible;
    }
  }
  if (normalized.startsWith("::ffff:")) {
    const tail = normalized.slice("::ffff:".length);
    if (isIP(tail) === 4) return tail;
  }
  const hextets = expandIpv6Hextets(normalized);
  if (!hextets) return null;
  const isZeroRun = (start: number, end: number): boolean =>
    hextets.slice(start, end).every(part => part === "0000");
  if (isZeroRun(0, 5) && hextets[5] === "ffff") {
    return hextetsToIpv4(hextets[6]!, hextets[7]!);
  }
  if (hextets[0] === "0064" && hextets[1] === "ff9b" && isZeroRun(2, 6)) {
    return hextetsToIpv4(hextets[6]!, hextets[7]!);
  }
  if (isZeroRun(0, 6)) {
    return hextetsToIpv4(hextets[6]!, hextets[7]!);
  }
  return null;
}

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
  const embedded = extractEmbeddedIpv4(ip);
  if (embedded) {
    return isPrivateOrLocalIpAddress(embedded);
  }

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
    const hextets = expandIpv6Hextets(normalized);
    if (!hextets) {
      return true;
    }
    const first = hextets[0]!;
    if (
      first.startsWith("fc") ||
      first.startsWith("fd") ||
      first.startsWith("fe8") ||
      first.startsWith("fe9") ||
      first.startsWith("fea") ||
      first.startsWith("feb")
    ) {
      return true;
    }
    return false;
  }

  return true;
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

export type DnsLookupFn = (
  hostname: string,
  options: { all: true; verbatim: true },
) => Promise<DnsLookupResult[]>;

export type SafeOutboundPinnedAddress = {
  address: string;
  family: number;
};

export type SafeOutboundTarget = {
  href: string;
  hostHeader: string;
  tlsServername: string;
  pinnedAddresses: SafeOutboundPinnedAddress[];
};

type HttpClientRequest = (
  options: RequestOptions,
  callback?: (res: IncomingMessage) => void,
) => {
  on(event: string, listener: (...args: unknown[]) => void): unknown;
  end(): void;
};

export type SafeOutboundTestDeps = {
  dnsLookup?: DnsLookupFn;
  httpsRequest?: HttpClientRequest;
  httpRequest?: HttpClientRequest;
};

let safeOutboundTestDeps: SafeOutboundTestDeps | null = null;

export function setSafeOutboundUrlTestDeps(
  deps: SafeOutboundTestDeps | null,
): void {
  safeOutboundTestDeps = deps;
}

function getDnsLookup(): DnsLookupFn {
  return safeOutboundTestDeps?.dnsLookup ?? lookup;
}

async function getHttpRequest(protocol: string): Promise<HttpClientRequest> {
  if (protocol === "https:") {
    if (safeOutboundTestDeps?.httpsRequest) {
      return safeOutboundTestDeps.httpsRequest;
    }
    const { default: https } = await import("node:https");
    return https.request.bind(https);
  }
  if (safeOutboundTestDeps?.httpRequest) {
    return safeOutboundTestDeps.httpRequest;
  }
  const { default: http } = await import("node:http");
  return http.request.bind(http);
}

async function resolvePinnedAddresses(
  hostname: string,
  dnsLookup: DnsLookupFn,
): Promise<SafeOutboundPinnedAddress[]> {
  const host = normalizeProxyHostname(hostname);
  const literalVersion = isIP(host);
  if (literalVersion !== 0) {
    return [{ address: host, family: literalVersion }];
  }

  let addresses: DnsLookupResult[];
  try {
    addresses = await dnsLookup(host, { all: true, verbatim: true });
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

  return addresses.map(({ address, family }) => ({ address, family }));
}

export async function resolveSafeOutboundProxyTarget(
  rawUrl: string,
): Promise<SafeOutboundTarget> {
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

  const pinnedAddresses = await resolvePinnedAddresses(
    parsed.hostname,
    getDnsLookup(),
  );

  return {
    href: `${parsed.protocol}//${parsed.host}${parsed.pathname}${parsed.search}`,
    hostHeader: parsed.host,
    tlsServername: parsed.hostname,
    pinnedAddresses,
  };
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
  const target = await resolveSafeOutboundProxyTarget(rawUrl);
  return target.href;
}

function nodeReadableToWebStream(stream: Readable): ReadableStream<Uint8Array> {
  return new ReadableStream<Uint8Array>({
    start(controller) {
      stream.on("data", chunk => {
        controller.enqueue(
          typeof chunk === "string" ? Buffer.from(chunk) : chunk,
        );
      });
      stream.on("end", () => {
        controller.close();
      });
      stream.on("error", error => {
        controller.error(error);
      });
    },
    cancel() {
      stream.destroy();
    },
  });
}

function pinnedLookup(
  pinnedAddresses: SafeOutboundPinnedAddress[],
): NonNullable<RequestOptions["lookup"]> {
  const [primary] = pinnedAddresses;
  return (_hostname, _options, callback) => {
    if (!primary) {
      callback(new Error("No pinned address"), "", 0);
      return;
    }
    callback(null, primary.address, primary.family);
  };
}

async function fetchPinnedSafeOutboundTarget(
  target: SafeOutboundTarget,
  init: RequestInit,
): Promise<Response> {
  const parsed = new URL(target.href);
  const requestFn = await getHttpRequest(parsed.protocol);
  const defaultPort = parsed.protocol === "https:" ? 443 : 80;
  const port = parsed.port ? Number(parsed.port) : defaultPort;
  const method = init.method ?? "GET";
  const initHeaders = new Headers(init.headers ?? {});

  const requestHeaders = Object.fromEntries(initHeaders.entries());
  requestHeaders.Host = target.hostHeader;

  const requestOptions: RequestOptions = {
    protocol: parsed.protocol,
    hostname: target.pinnedAddresses[0]?.address,
    host: target.pinnedAddresses[0]?.address,
    port,
    path: `${parsed.pathname}${parsed.search}`,
    method,
    headers: requestHeaders,
    lookup: pinnedLookup(target.pinnedAddresses),
  };

  if (parsed.protocol === "https:") {
    requestOptions.servername = target.tlsServername;
    requestOptions.rejectUnauthorized = true;
  }

  return await new Promise<Response>((resolve, reject) => {
    const req = requestFn(requestOptions, res => {
      const headers = new Headers();
      for (const [key, value] of Object.entries(res.headers)) {
        if (value === undefined) {
          continue;
        }
        headers.set(
          key,
          Array.isArray(value) ? value.join(", ") : String(value),
        );
      }

      const body = nodeReadableToWebStream(res);
      resolve(
        new Response(body, {
          status: res.statusCode ?? 502,
          headers,
        }),
      );
    });

    req.on("error", reject);
    req.end();
  });
}

export async function fetchSafeOutboundUrl(
  rawUrl: string,
  init: RequestInit = {},
): Promise<Response> {
  let currentTarget = await resolveSafeOutboundProxyTarget(rawUrl);
  const headers = init.headers;
  const method = init.method ?? "GET";

  for (let hop = 0; hop <= MAX_PROXY_REDIRECTS; hop++) {
    const response = await fetchPinnedSafeOutboundTarget(currentTarget, {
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

    const nextRaw = new URL(location, currentTarget.href).href;
    currentTarget = await resolveSafeOutboundProxyTarget(nextRaw);
  }

  throw new UnsafeOutboundUrlError("Too many redirects");
}
