import { expect, test } from "@playwright/test";
import { classifyDomainConnection } from "@/lib/domainConnection";

test("DNS pointing to the server stays pending until HTTPS serves the website", () => {
  expect(classifyDomainConnection({
    servesWebsite: false,
    resolvedIps: ["203.0.113.10"],
    serverIp: "203.0.113.10",
  })).toEqual({ status: "dns_ready", verification: "dns" });
});

test("a successful website verification confirms the secure domain connection", () => {
  expect(classifyDomainConnection({
    servesWebsite: true,
    resolvedIps: [],
    serverIp: null,
  })).toEqual({ status: "connected", verification: "application" });
});

test("DNS setup explains when the server address is not configured", () => {
  expect(classifyDomainConnection({
    servesWebsite: false,
    resolvedIps: [],
    serverIp: null,
  })).toEqual({ status: "not_configured", verification: null });
});
