import { describe, expect, test } from "bun:test";

import {
  assertSafeOutboundProxyUrl,
  isBlockedProxyHostname,
  isPrivateOrLocalIpAddress,
  UnsafeOutboundUrlError,
} from "../source/services/web/safe-outbound-url.ts";

describe("isPrivateOrLocalIpAddress", () => {
  test("blocks loopback, private, and link-local IPv4", () => {
    expect(isPrivateOrLocalIpAddress("127.0.0.1")).toBe(true);
    expect(isPrivateOrLocalIpAddress("10.0.0.5")).toBe(true);
    expect(isPrivateOrLocalIpAddress("172.16.1.2")).toBe(true);
    expect(isPrivateOrLocalIpAddress("172.31.255.255")).toBe(true);
    expect(isPrivateOrLocalIpAddress("192.168.1.1")).toBe(true);
    expect(isPrivateOrLocalIpAddress("169.254.169.254")).toBe(true);
    expect(isPrivateOrLocalIpAddress("0.0.0.0")).toBe(true);
    expect(isPrivateOrLocalIpAddress("100.64.1.1")).toBe(true);
  });

  test("allows public IPv4", () => {
    expect(isPrivateOrLocalIpAddress("8.8.8.8")).toBe(false);
    expect(isPrivateOrLocalIpAddress("1.1.1.1")).toBe(false);
    expect(isPrivateOrLocalIpAddress("172.32.0.1")).toBe(false);
  });

  test("blocks loopback, ULA, and link-local IPv6", () => {
    expect(isPrivateOrLocalIpAddress("::1")).toBe(true);
    expect(isPrivateOrLocalIpAddress("::")).toBe(true);
    expect(isPrivateOrLocalIpAddress("fc00::1")).toBe(true);
    expect(isPrivateOrLocalIpAddress("fd12:3456::1")).toBe(true);
    expect(isPrivateOrLocalIpAddress("fe80::1")).toBe(true);
    expect(isPrivateOrLocalIpAddress("::ffff:127.0.0.1")).toBe(true);
    expect(isPrivateOrLocalIpAddress("::ffff:192.168.0.1")).toBe(true);
  });

  test("allows public IPv6", () => {
    expect(isPrivateOrLocalIpAddress("2001:4860:4860::8888")).toBe(false);
  });
});

describe("isBlockedProxyHostname", () => {
  test("blocks localhost and special-use names", () => {
    expect(isBlockedProxyHostname("localhost")).toBe(true);
    expect(isBlockedProxyHostname("Foo.Localhost")).toBe(true);
    expect(isBlockedProxyHostname("printer.local")).toBe(true);
    expect(isBlockedProxyHostname("svc.internal")).toBe(true);
    expect(isBlockedProxyHostname("metadata.google.internal")).toBe(true);
  });

  test("blocks literal private IPs as hostnames", () => {
    expect(isBlockedProxyHostname("127.0.0.1")).toBe(true);
    expect(isBlockedProxyHostname("[::1]")).toBe(true);
    expect(isBlockedProxyHostname("169.254.169.254")).toBe(true);
  });

  test("allows public hostnames", () => {
    expect(isBlockedProxyHostname("stream.example.com")).toBe(false);
    expect(isBlockedProxyHostname("ice1.somafm.com")).toBe(false);
  });
});

describe("assertSafeOutboundProxyUrl", () => {
  test("rejects non-http schemes and credentials", async () => {
    await expect(
      assertSafeOutboundProxyUrl("file:///etc/passwd"),
    ).rejects.toBeInstanceOf(UnsafeOutboundUrlError);
    await expect(
      assertSafeOutboundProxyUrl("https://user:pass@example.com/a"),
    ).rejects.toBeInstanceOf(UnsafeOutboundUrlError);
  });

  test("rejects private literal hosts", async () => {
    await expect(
      assertSafeOutboundProxyUrl("http://127.0.0.1/secret"),
    ).rejects.toMatchObject({
      name: "UnsafeOutboundUrlError",
      message: "Stream url host is not allowed",
    });
    await expect(
      assertSafeOutboundProxyUrl("http://169.254.169.254/latest/meta-data/"),
    ).rejects.toBeInstanceOf(UnsafeOutboundUrlError);
    await expect(
      assertSafeOutboundProxyUrl("http://192.168.0.1:8080/audio"),
    ).rejects.toBeInstanceOf(UnsafeOutboundUrlError);
  });

  test("returns a reconstructed public https url", async () => {
    const safe = await assertSafeOutboundProxyUrl(
      "https://example.com/stream.mp3",
    );
    expect(safe).toBe("https://example.com/stream.mp3");
  });
});
