import { lookup, resolveTxt } from "node:dns/promises";
import { request } from "node:https";
import type { LookupFunction } from "node:net";
import { connect } from "node:tls";
import { isPrivateAddress, isScannableDomain, type DomainObservations } from "@countersign/core";

const PROBE_TIMEOUT_MS = 5_000;
const HTTPS_PORT = 443;
const DAY_MS = 86_400_000;

export type ScanDomain = (domain: string) => Promise<DomainObservations>;

export class UnscannableDomain extends Error {}

/** Resolves once and refuses private targets; every probe then connects to this address only. */
async function publicAddress(domain: string): Promise<{ address: string; family: number }> {
  if (!isScannableDomain(domain)) throw new UnscannableDomain("Domain must be a public hostname like vendor.com");
  const found = await lookup(domain, { verbatim: true }).catch((e: NodeJS.ErrnoException) => {
    throw new Error(e.code === "ENOTFOUND" ? `${domain} has no DNS address` : `DNS lookup failed (${e.code ?? e.message})`);
  });
  if (isPrivateAddress(found.address)) throw new UnscannableDomain("Domain resolves to a private address");
  return found;
}

function certificateDaysLeft(domain: string, address: string, now: Date): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = connect({ host: address, port: HTTPS_PORT, servername: domain, timeout: PROBE_TIMEOUT_MS }, () => {
      const validTo = socket.getPeerCertificate().valid_to;
      socket.end();
      if (!validTo) return reject(new Error("No certificate presented"));
      resolve(Math.floor((new Date(validTo).getTime() - now.getTime()) / DAY_MS));
    });
    socket.on("timeout", () => socket.destroy(new Error("TLS handshake timed out")));
    socket.on("error", reject);
  });
}

/** Pins the HTTP request to the vetted address so a second DNS answer can't redirect it. */
function pinnedLookup(target: { address: string; family: number }): LookupFunction {
  return (_host, options, done) => {
    if (options.all) done(null, [target]);
    else done(null, target.address, target.family);
  };
}

function hasHsts(domain: string, target: { address: string; family: number }): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const req = request(
      { host: domain, port: HTTPS_PORT, method: "HEAD", path: "/", timeout: PROBE_TIMEOUT_MS, lookup: pinnedLookup(target) },
      (res) => {
        res.resume();
        resolve(Boolean(res.headers["strict-transport-security"]));
      },
    );
    req.on("timeout", () => req.destroy(new Error("HTTPS request timed out")));
    req.on("error", reject);
    req.end();
  });
}

async function txtRecords(name: string): Promise<string[] | null> {
  try {
    return (await resolveTxt(name)).map((chunks) => chunks.join(""));
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    if (code === "ENODATA" || code === "ENOTFOUND") return [];
    return null;
  }
}

function dmarcPolicy(records: string[] | null): DomainObservations["dmarcPolicy"] {
  const record = records?.find((r) => r.toLowerCase().startsWith("v=dmarc1"));
  const policy = record?.match(/;\s*p=(none|quarantine|reject)/i)?.[1]?.toLowerCase();
  return (policy as DomainObservations["dmarcPolicy"]) ?? null;
}

/** Probes a vendor's public domain for TLS, HSTS, SPF and DMARC. Throws UnscannableDomain for unsafe targets. */
export const scanDomain: ScanDomain = async (domain) => {
  const target = await publicAddress(domain);
  const [tls, hsts, spf, dmarc] = await Promise.allSettled([certificateDaysLeft(domain, target.address, new Date()), hasHsts(domain, target), txtRecords(domain), txtRecords(`_dmarc.${domain}`)]);
  const spfRecords = spf.status === "fulfilled" ? spf.value : null;
  return {
    tlsDaysLeft: tls.status === "fulfilled" ? tls.value : null,
    tlsError: tls.status === "rejected" ? (tls.reason as Error).message : null,
    hsts: hsts.status === "fulfilled" ? hsts.value : null,
    spf: spfRecords ? spfRecords.some((r) => r.toLowerCase().startsWith("v=spf1")) : null,
    dmarcPolicy: dmarcPolicy(dmarc.status === "fulfilled" ? dmarc.value : null),
  };
};
