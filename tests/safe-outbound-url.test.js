import { describe, expect, test } from "bun:test";
import { EventEmitter } from "node:events";
import { Readable } from "node:stream";

import {
  assertSafeOutboundProxyUrl,
  fetchSafeOutboundUrl,
  isBlockedProxyHostname,
  isPrivateOrLocalIpAddress,
  setSafeOutboundUrlTestDeps,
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

  test("blocks IPv4-mapped and translated forms that hide loopback/private IPv4", () => {
    expect(isPrivateOrLocalIpAddress("::ffff:7f00:1")).toBe(true);
    expect(isPrivateOrLocalIpAddress("::ffff:7f00:0001")).toBe(true);
    expect(isPrivateOrLocalIpAddress("0:0:0:0:0:ffff:7f00:1")).toBe(true);
    expect(isPrivateOrLocalIpAddress("::ffff:c0a8:1")).toBe(true);
    expect(isPrivateOrLocalIpAddress("::127.0.0.1")).toBe(true);
    expect(isPrivateOrLocalIpAddress("64:ff9b::7f00:1")).toBe(true);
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
    setSafeOutboundUrlTestDeps({
      dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
    });
    try {
      const safe = await assertSafeOutboundProxyUrl(
        "https://example.com/stream.mp3",
      );
      expect(safe).toBe("https://example.com/stream.mp3");
    } finally {
      setSafeOutboundUrlTestDeps(null);
    }
  });

  test("rejects hostnames that resolve to IPv4-mapped loopback in hex form", async () => {
    setSafeOutboundUrlTestDeps({
      dnsLookup: async () => [{ address: "::ffff:7f00:1", family: 6 }],
    });
    try {
      await expect(
        assertSafeOutboundProxyUrl("https://evil.example/stream"),
      ).rejects.toMatchObject({
        message: "Stream url host resolves to a private address",
      });
    } finally {
      setSafeOutboundUrlTestDeps(null);
    }
  });
});

describe("fetchSafeOutboundUrl", () => {
  test("pins validated DNS addresses and does not re-resolve on connect", async () => {
    let dnsCalls = 0;
    const publicIp = "93.184.216.34";

    setSafeOutboundUrlTestDeps({
      dnsLookup: async () => {
        dnsCalls += 1;
        if (dnsCalls === 1) {
          return [{ address: publicIp, family: 4 }];
        }
        return [{ address: "127.0.0.1", family: 4 }];
      },
      httpsRequest: (options, callback) => {
        expect(options.servername).toBe("example.com");
        expect(options.headers?.Host).toBe("example.com");

        let lookedUpAddress;
        options.lookup("example.com", { all: false }, (error, address) => {
          expect(error).toBeNull();
          lookedUpAddress = address;
        });
        expect(lookedUpAddress).toBe(publicIp);

        const res = Readable.from(["ok"]);
        res.statusCode = 200;
        res.headers = { "content-type": "audio/mpeg" };
        callback(res);

        const req = new EventEmitter();
        req.end = () => {};
        return req;
      },
    });

    try {
      const response = await fetchSafeOutboundUrl("https://example.com/a.mp3");
      expect(dnsCalls).toBe(1);
      expect(response.status).toBe(200);
      await expect(response.text()).resolves.toBe("ok");
    } finally {
      setSafeOutboundUrlTestDeps(null);
    }
  });

  test("re-resolves and re-pins each redirect hop", async () => {
    const seenHosts = [];

    setSafeOutboundUrlTestDeps({
      dnsLookup: async hostname => {
        seenHosts.push(hostname);
        return [{ address: "93.184.216.34", family: 4 }];
      },
      httpsRequest: (options, callback) => {
        const path = options.path ?? "";
        const res =
          path === "/first" ? Readable.from([]) : Readable.from(["redirected"]);
        res.headers = {};
        if (path === "/first") {
          res.statusCode = 302;
          res.headers.location = "https://cdn.example.com/second";
        } else {
          res.statusCode = 200;
          res.headers["content-type"] = "audio/mpeg";
        }
        callback(res);
        const req = new EventEmitter();
        req.end = () => {};
        return req;
      },
    });

    try {
      const response = await fetchSafeOutboundUrl(
        "https://origin.example.com/first",
      );
      expect(seenHosts).toEqual(["origin.example.com", "cdn.example.com"]);
      expect(response.status).toBe(200);
      await expect(response.text()).resolves.toBe("redirected");
    } finally {
      setSafeOutboundUrlTestDeps(null);
    }
  });
});
