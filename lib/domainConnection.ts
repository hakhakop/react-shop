export type DomainConnectionStatus =
  | "connected"
  | "dns_ready"
  | "waiting_for_dns"
  | "not_configured";

export type DomainConnectionVerification = "application" | "dns" | null;

export function classifyDomainConnection(input: {
  servesWebsite: boolean;
  resolvedIps: string[];
  serverIp: string | null;
}) {
  if (input.servesWebsite) {
    return {
      status: "connected" as const,
      verification: "application" as const,
    };
  }

  if (input.serverIp && input.resolvedIps.includes(input.serverIp)) {
    return {
      status: "dns_ready" as const,
      verification: "dns" as const,
    };
  }

  return {
    status: input.serverIp ? "waiting_for_dns" as const : "not_configured" as const,
    verification: null,
  };
}
