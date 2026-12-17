/** What an outside-in scan of a vendor's public domain observed. Null means the probe could not tell. */
export interface DomainObservations {
  tlsDaysLeft: number | null;
  tlsError: string | null;
  hsts: boolean | null;
  spf: boolean | null;
  dmarcPolicy: "none" | "quarantine" | "reject" | null;
}

export type SignalStatus = "PASS" | "WARN" | "FAIL";

export interface DomainSignal {
  key: "TLS" | "HSTS" | "SPF" | "DMARC";
  label: string;
  status: SignalStatus;
  detail: string;
}

export const TLS_WARN_DAYS = 21;

function tlsSignal(o: DomainObservations): DomainSignal {
  const base = { key: "TLS", label: "TLS Certificate" } as const;
  if (o.tlsError || o.tlsDaysLeft === null) return { ...base, status: "FAIL", detail: o.tlsError ?? "No certificate could be read" };
  if (o.tlsDaysLeft < 0) return { ...base, status: "FAIL", detail: `Expired ${-o.tlsDaysLeft} days ago` };
  if (o.tlsDaysLeft <= TLS_WARN_DAYS) return { ...base, status: "WARN", detail: `Expires in ${o.tlsDaysLeft} days` };
  return { ...base, status: "PASS", detail: `Valid for ${o.tlsDaysLeft} more days` };
}

function dmarcSignal(o: DomainObservations): DomainSignal {
  const base = { key: "DMARC", label: "DMARC" } as const;
  if (o.dmarcPolicy === null) return { ...base, status: "FAIL", detail: "No DMARC record, so mail from this domain can be spoofed" };
  if (o.dmarcPolicy === "none") return { ...base, status: "WARN", detail: "Policy is none: spoofed mail is reported, not blocked" };
  return { ...base, status: "PASS", detail: `Policy is ${o.dmarcPolicy}` };
}

/** Turns raw observations into the signals shown on the vendor record. */
export function domainSignals(o: DomainObservations): DomainSignal[] {
  return [
    tlsSignal(o),
    { key: "HSTS", label: "HSTS", status: o.hsts ? "PASS" : "WARN", detail: o.hsts ? "Browsers are told to use HTTPS only" : "No Strict-Transport-Security header" },
    { key: "SPF", label: "SPF", status: o.spf ? "PASS" : "WARN", detail: o.spf ? "Sending servers are published" : "No SPF record" },
    dmarcSignal(o),
  ];
}

/** Worst status across signals; drives the one-word summary on the Vendors list. */
export function worstSignal(signals: DomainSignal[]): SignalStatus {
  if (signals.some((s) => s.status === "FAIL")) return "FAIL";
  if (signals.some((s) => s.status === "WARN")) return "WARN";
  return "PASS";
}

const HOSTNAME = /^(?=.{1,253}$)(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))+$/;

/** A bare public hostname: lowercase labels, at least one dot, no scheme, port or path. */
export function isScannableDomain(domain: string): boolean {
  return HOSTNAME.test(domain) && !domain.endsWith(".local") && !domain.endsWith(".internal") && !domain.endsWith(".localhost");
}

const IPV4_OCTETS = 4;
const OCTET_MAX = 255;
const MAPPED_V4_PREFIX = "::ffff:";

/** Blocked IPv4 ranges as [first octet, second octet low, second octet high]. */
const BLOCKED_V4: readonly [number, number, number][] = [
  [0, 0, OCTET_MAX], // unspecified
  [10, 0, OCTET_MAX], // private
  [127, 0, OCTET_MAX], // loopback
  [169, 254, 254], // link-local
  [172, 16, 31], // private
  [192, 168, 168], // private
  [100, 64, 127], // carrier-grade NAT
];
/** 224.0.0.0 and above is multicast or reserved. */
const MULTICAST_FIRST_OCTET = 224;

/** True for addresses a scan must never connect to: loopback, private, link-local, CGNAT, multicast, unspecified. */
export function isPrivateAddress(ip: string): boolean {
  const v4 = ip.startsWith(MAPPED_V4_PREFIX) ? ip.slice(MAPPED_V4_PREFIX.length) : ip;
  const parts = v4.split(".").map(Number);
  if (parts.length === IPV4_OCTETS && parts.every((n) => Number.isInteger(n) && n >= 0 && n <= OCTET_MAX)) {
    const [a, b] = parts as [number, number, number, number];
    return a >= MULTICAST_FIRST_OCTET || BLOCKED_V4.some(([first, low, high]) => a === first && b >= low && b <= high);
  }
  const v6 = ip.toLowerCase();
  return v6 === "::" || v6 === "::1" || v6.startsWith("fc") || v6.startsWith("fd") || v6.startsWith("fe80") || v6.startsWith("ff");
}
