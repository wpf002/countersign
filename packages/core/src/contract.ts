import { cite, dollars, quantities, splitSentences, type Sentence } from "./text.js";
import type { Finding, Outcome, Severity, Tier } from "./types.js";

export const PLAYBOOK_VERSION = "msa-playbook-2026.12-1";

export interface ReviewContext {
  tier: Tier;
  personalData: boolean;
  /** extra names that refer to the vendor in the contract, e.g. "Acme" */
  vendorTerms?: string[];
  preferredLaw?: string[];
}

export interface ClauseDef {
  key: string;
  title: string;
  preferred: string;
  fallback: string;
  unacceptable: string;
  suggestion: string;
}

interface Doc {
  text: string;
  sentences: Sentence[];
  ctx: ReviewContext;
  vendorRe: RegExp;
  customerRe: RegExp;
}

type Result = { outcome: Outcome; severity: Severity; rationale: string; at: Sentence | null; confidence?: number };
type Evaluator = (d: Doc) => Result;

const US_STATES =
  /alabama|alaska|arizona|arkansas|california|colorado|connecticut|delaware|florida|georgia|hawaii|idaho|illinois|indiana|iowa|kansas|kentucky|louisiana|maine|maryland|massachusetts|michigan|minnesota|mississippi|missouri|montana|nebraska|nevada|new hampshire|new jersey|new mexico|new york|north carolina|north dakota|ohio|oklahoma|oregon|pennsylvania|rhode island|south carolina|south dakota|tennessee|texas|utah|vermont|virginia|washington|west virginia|wisconsin|wyoming|district of columbia/i;

function find(d: Doc, re: RegExp, headingRe?: RegExp): Sentence[] {
  return d.sentences.filter(
    (s) => re.test(s.text) && (!headingRe || headingRe.test(s.heading) || headingRe.test(s.parentHeading)),
  );
}
function findIn(d: Doc, headingRe: RegExp): Sentence[] {
  return d.sentences.filter((s) => headingRe.test(s.heading) || headingRe.test(s.parentHeading));
}
const r = (outcome: Outcome, severity: Severity, rationale: string, at: Sentence | null, confidence = 0.85): Result => ({
  outcome,
  severity,
  rationale,
  at,
  confidence,
});
const strict = (d: Doc) => d.ctx.tier === "ELEVATED";

/* ------------------------------------------------------------------ clauses */

const evaluators: Record<string, Evaluator> = {
  LIABILITY_CAP(d) {
    const section = findIn(d, /liabilit/i);
    const capRe = /(shall not exceed|will not exceed|limited to|in no event[^.]*exceed|aggregate liability|maximum liability|total liability)/i;
    const caps = (section.length ? section : d.sentences).filter((s) => capRe.test(s.text) && /liab/i.test(s.text + s.heading));
    if (!caps.length)
      return r("FALLBACK", "MEDIUM", "No liability cap found. Confirm uncapped liability is intended and mutual.", section[0] ?? null, 0.6);
    const cap = caps[0]!;
    const months = quantities(cap.text, /months?/i);
    const mult = [...cap.text.matchAll(/\b(one|two|three|four|five|\d+(?:\.\d+)?)\s*(?:\(\d+\)\s*)?(?:times|x)\b/gi)].map((m) =>
      ({ one: 1, two: 2, three: 3, four: 4, five: 5 })[(m[1] ?? "").toLowerCase() as "one"] ?? Number(m[1]),
    );
    const usd = dollars(cap.text);
    const scope = (section.length ? section : caps).map((s) => s.text).join(" ");
    const carveData = /(except|exclud|shall not apply|not limit)[^.]{0,400}(data (breach|protection)|security (breach|incident|obligations)|breach of (section \S+ \()?(data|security|confidential))/i.test(scope) ||
      /super[- ]?cap|separate cap/i.test(scope);

    let ok: boolean | null = null;
    let desc = "";
    if (months.length) {
      ok = Math.max(...months) >= 12;
      desc = `${Math.max(...months)} months of fees`;
    } else if (mult.length) {
      ok = Math.max(...mult) >= 1;
      desc = `${Math.max(...mult)}x fees`;
    } else if (usd.length) {
      ok = Math.max(...usd) >= 1_000_000;
      desc = `$${Math.max(...usd).toLocaleString("en-US")}`;
    }
    if (ok === null) return r("FALLBACK", "MEDIUM", "Cap language found but the amount couldn't be parsed. Review manually.", cap, 0.4);
    if (!ok) return r("ESCALATE", "HIGH", `Cap is ${desc}, below the 12-months-of-fees floor.`, cap);
    if (!carveData)
      return r("FALLBACK", "MEDIUM", `Cap is ${desc}, but data breach and confidentiality aren't carved out or super-capped.`, cap);
    return r("ACCEPTABLE", "INFO", `Cap is ${desc} with data/confidentiality carve-outs.`, cap);
  },

  INDEMNITY(d) {
    const all = find(d, /indemnif|hold harmless/i);
    if (!all.length) return r("ESCALATE", "HIGH", "No indemnification clause. Vendor IP infringement indemnity is required.", null);
    const byVendor = all.filter((s) => new RegExp(String.raw`(${d.vendorRe.source}|either party|each party)\s+(shall|will|agrees to)\s+(defend|indemnify)`, "i").test(s.text));
    const ip = byVendor.find((s) => /intellectual property|infring|patent|copyright/i.test(s.text));
    if (ip) return r("ACCEPTABLE", "INFO", "Vendor defends and indemnifies against IP infringement claims.", ip);
    if (byVendor.length) return r("FALLBACK", "MEDIUM", "Vendor indemnity exists but doesn't clearly cover IP infringement.", byVendor[0]!);
    const byCustomer = all.find((s) => new RegExp(String.raw`(${d.customerRe.source})\s+(shall|will|agrees to)\s+(defend|indemnify)`, "i").test(s.text));
    return r("ESCALATE", "HIGH", "Only the customer indemnifies. No vendor indemnity found.", byCustomer ?? all[0]!);
  },

  DATA_PROTECTION(d) {
    const hit = find(d, /data processing (agreement|addendum)|\bDPA\b|GDPR|CCPA|CPRA|data protection laws?|privacy laws?/i)[0];
    if (hit) return r("ACCEPTABLE", "INFO", "References a DPA or data protection law.", hit);
    return d.ctx.personalData
      ? r("ESCALATE", "HIGH", "Personal data is in scope but the contract has no DPA or data protection terms.", null)
      : r("ACCEPTABLE", "INFO", "No DPA, and no personal data in scope.", null, 0.7);
  },

  SECURITY_OBLIGATIONS(d) {
    const hit = find(d, /(administrative,? physical,? and technical safeguards|industry[- ]standard (security|safeguards)|SOC ?2|ISO\/?(IEC)? ?27001|encrypt|information security program)/i)[0];
    if (hit) return r("ACCEPTABLE", "INFO", "Vendor commits to defined security safeguards.", hit);
    return strict(d)
      ? r("ESCALATE", "HIGH", "No security obligations on a high-risk vendor.", null)
      : r("FALLBACK", "MEDIUM", "No security obligations. Add the standard security exhibit.", null);
  },

  BREACH_NOTIFICATION(d) {
    const hits = find(d, /((notify|notification|inform)[^.]{0,160}(breach|security incident|unauthori[sz]ed (access|disclosure))|(breach|security incident)[^.]{0,160}(notify|notification|inform))/i);
    if (!hits.length)
      return d.ctx.personalData || d.ctx.tier !== "FAST_LANE"
        ? r("ESCALATE", "HIGH", "No breach notification obligation.", null)
        : r("FALLBACK", "LOW", "No breach notification obligation.", null);
    for (const s of hits) {
      const hours = quantities(s.text, /hours?/i);
      const days = quantities(s.text, /days?/i).map((n) => n * 24);
      const window = [...hours, ...days];
      if (window.length) {
        const w = Math.min(...window);
        if (w <= 72) return r("ACCEPTABLE", "INFO", `Breach notice within ${w} hours.`, s);
        if (w <= 168) return r("FALLBACK", "MEDIUM", `Breach notice within ${w} hours. Playbook wants 72.`, s);
        return r("ESCALATE", "HIGH", `Breach notice window is ${Math.round(w / 24)} days. Playbook wants 72 hours.`, s);
      }
    }
    const s = hits[0]!;
    if (/without undue delay|promptly|immediately/i.test(s.text))
      return r("FALLBACK", "MEDIUM", "Breach notice is \"without undue delay\" with no hard deadline. Add 72 hours.", s);
    return r("ESCALATE", "HIGH", "Breach notice has no deadline.", s, 0.7);
  },

  TERMINATION_CONVENIENCE(d) {
    const hits = find(d, /terminat\w*[^.]{0,120}(for convenience|for any reason|without cause|at any time)/i);
    const mine = hits.find((s) => new RegExp(String.raw`(${d.customerRe.source}|either party|each party)`, "i").test(s.text));
    if (mine) {
      const days = quantities(mine.text, /days?/i);
      if (days.length && Math.max(...days) > 90) return r("FALLBACK", "LOW", `Termination for convenience needs ${Math.max(...days)} days notice.`, mine);
      return r("ACCEPTABLE", "INFO", "Customer can terminate for convenience.", mine);
    }
    if (hits.length) return r("FALLBACK", "MEDIUM", "Only the vendor can terminate for convenience.", hits[0]!);
    return r("FALLBACK", "LOW", "No termination for convenience. Fallback: exit at renewal with notice.", null, 0.75);
  },

  AUTO_RENEWAL(d) {
    const hit = find(d, /(automatically renew|auto-?renew|renew automatically|successive (renewal )?(terms|periods))/i).find(
      (s) => !/(does not|shall not|will not|won't|doesn't) (auto-?)?renew/i.test(s.text),
    );
    if (!hit) return r("ACCEPTABLE", "INFO", "No auto-renewal.", null, 0.75);
    const near = [hit, ...d.sentences.filter((s) => s.start > hit.start && s.start - hit.end < 400)].slice(0, 2);
    const days = near.flatMap((s) => quantities(s.text, /days?/i));
    if (!days.length) return r("FALLBACK", "LOW", "Auto-renews; non-renewal notice period not stated.", hit, 0.6);
    const n = Math.max(...days);
    if (n <= 30) return r("ACCEPTABLE", "LOW", `Auto-renews with ${n} days non-renewal notice.`, hit);
    if (n <= 90) return r("FALLBACK", n > 60 ? "MEDIUM" : "LOW", `Auto-renews with ${n} days non-renewal notice. Playbook wants 30.`, hit);
    return r("ESCALATE", "MEDIUM", `Auto-renews with ${n} days notice, too long to manage.`, hit);
  },

  GOVERNING_LAW(d) {
    const hit = find(d, /governed by|governing law/i)[0];
    if (!hit) return r("FALLBACK", "LOW", "No governing law stated.", null);
    const m = hit.text.match(/laws? of (?:the )?(?:[Ss]tate of |[Cc]ommonwealth of )?([A-Z][A-Za-z]+(?: [A-Z][a-z]+)*)/);
    const place = m?.[1] ?? "";
    const preferred = (d.ctx.preferredLaw ?? ["Texas", "Delaware", "New York"]).map((x) => x.toLowerCase());
    if (preferred.includes(place.toLowerCase())) return r("ACCEPTABLE", "INFO", `${place} law.`, hit);
    if (US_STATES.test(place)) return r("FALLBACK", "LOW", `${place} law. Preferred: ${preferred.map(cap).join(", ")}.`, hit);
    if (place) return r("ESCALATE", "MEDIUM", `Non-US governing law (${place}).`, hit);
    return r("FALLBACK", "LOW", "Governing law clause present but the jurisdiction couldn't be parsed.", hit, 0.5);
  },

  CONFIDENTIALITY(d) {
    const hits = find(d, /confidential information/i);
    if (!hits.length) return r("ESCALATE", "HIGH", "No confidentiality clause.", null);
    const section = findIn(d, /confidential/i);
    const years = (section.length ? section : hits).flatMap((s) => quantities(s.text, /years?/i));
    if (years.length && Math.max(...years) < 3)
      return r("FALLBACK", "MEDIUM", `Confidentiality survives only ${Math.max(...years)} years.`, hits[0]!);
    return r("ACCEPTABLE", "INFO", "Confidentiality obligations present.", hits[0]!);
  },

  DATA_USE(d) {
    const dataRe = /(customer|client|your) (data|content|information)/i;
    const bad = d.sentences.find((s) => dataRe.test(s.text) && /\b(train|training|machine learning|artificial intelligence|AI models?|any purpose|any lawful purpose)\b/i.test(s.text) && !/shall not|will not|may not|does not|never/i.test(s.text));
    if (bad) return r("ESCALATE", "HIGH", "Vendor can use customer data for training or any purpose.", bad);
    const agg = d.sentences.find((s) => dataRe.test(s.text) && /(aggregate|anonymi[sz]ed|de-identified|improve (its|our|the) (products|services))/i.test(s.text) && !/shall not|will not/i.test(s.text));
    if (agg) return r("FALLBACK", "MEDIUM", "Vendor can use aggregated or de-identified customer data.", agg);
    const own = d.sentences.find((s) => dataRe.test(s.text) && /(retains?|owns?|shall own)[^.]{0,40}(all )?(right|title|interest)/i.test(s.text));
    if (own) return r("ACCEPTABLE", "INFO", "Customer retains ownership of its data.", own);
    return r("FALLBACK", "LOW", "No explicit statement that the customer owns its data.", null, 0.7);
  },

  UNILATERAL_AMENDMENT(d) {
    const hit = d.sentences.find(
      (s) =>
        /(may|can|reserves the right to) (modify|amend|update|change|revise) (these terms|this agreement|the terms|the agreement)/i.test(s.text) &&
        !/mutual|signed by both|in writing (and )?signed/i.test(s.text),
    );
    if (hit) return r("ESCALATE", "HIGH", "Vendor can change the terms on its own.", hit);
    return r("ACCEPTABLE", "INFO", "Amendments require both parties.", null, 0.75);
  },

  SUBPROCESSORS(d) {
    const hits = find(d, /sub-?processors?|subcontract/i);
    if (!hits.length)
      return d.ctx.personalData
        ? r("FALLBACK", "MEDIUM", "Personal data in scope but no subprocessor terms.", null)
        : r("ACCEPTABLE", "INFO", "No subprocessor terms needed.", null, 0.7);
    const noNotice = hits.find((s) => /without (prior )?notice|sole discretion/i.test(s.text));
    if (noNotice) return r("ESCALATE", "MEDIUM", "Vendor can add subprocessors without notice.", noNotice);
    const notice = hits.find((s) => /(notice|notify)|object/i.test(s.text));
    if (notice) return r("ACCEPTABLE", "INFO", "Notice of new subprocessors with a right to object.", notice);
    return r("FALLBACK", "MEDIUM", "Subprocessors allowed but no notice or objection right.", hits[0]!);
  },

  INSURANCE(d) {
    const hits = find(d, /insurance/i);
    if (!hits.length)
      return strict(d)
        ? r("ESCALATE", "MEDIUM", "No insurance requirement on a high-risk vendor.", null)
        : r("FALLBACK", "LOW", "No insurance requirement.", null);
    const cyber = hits.find((s) => /(cyber|network security|privacy liability|technology errors|tech(nology)? e&o)/i.test(s.text));
    if (!cyber)
      return r(strict(d) ? "ESCALATE" : "FALLBACK", "MEDIUM", "Insurance clause has no cyber liability coverage.", hits[0]!);
    const amt = dollars(cyber.text);
    const n = amt.length ? Math.max(...amt) : 0;
    if (n >= 5_000_000) return r("ACCEPTABLE", "INFO", `Cyber coverage $${(n / 1e6).toFixed(0)}M.`, cyber);
    if (n >= 2_000_000) return r("FALLBACK", "LOW", `Cyber coverage $${(n / 1e6).toFixed(0)}M. Playbook wants $5M.`, cyber);
    return r(strict(d) ? "ESCALATE" : "FALLBACK", "MEDIUM", n ? `Cyber coverage only $${n.toLocaleString("en-US")}.` : "Cyber coverage amount not stated.", cyber);
  },

  SERVICE_LEVELS(d) {
    const hit = d.sentences.find((s) => /(\d{2}(?:\.\d+)?)\s*%/.test(s.text) && /(uptime|availability|available)/i.test(s.text));
    if (!hit) return r("FALLBACK", strict(d) ? "MEDIUM" : "LOW", "No uptime commitment.", null, 0.75);
    const pct = Math.max(...[...hit.text.matchAll(/(\d{2}(?:\.\d+)?)\s*%/g)].map((m) => Number(m[1])));
    if (pct >= 99.9) return r("ACCEPTABLE", "INFO", `${pct}% uptime.`, hit);
    if (pct >= 99.5) return r("FALLBACK", "LOW", `${pct}% uptime. Playbook wants 99.9%.`, hit);
    return r(strict(d) ? "ESCALATE" : "FALLBACK", "MEDIUM", `${pct}% uptime is below 99.5%.`, hit);
  },

  PRICE_INCREASE(d) {
    const hit = d.sentences.find((s) => /(increase|adjust|raise)[^.]{0,80}(fees|prices?|pricing|rates)|(fees|prices?|pricing|rates)[^.]{0,80}(increase|adjust)/i.test(s.text));
    if (!hit) return r("ACCEPTABLE", "INFO", "No price increase terms.", null, 0.7);
    if (/\bCPI\b|consumer price index/i.test(hit.text) && !/plus|\+/.test(hit.text)) return r("ACCEPTABLE", "INFO", "Increases capped at CPI.", hit);
    const pcts = [...hit.text.matchAll(/(\d+(?:\.\d+)?)\s*%|(\w+)\s*percent/gi)].map((m) => Number(m[1] ?? NaN)).filter((n) => !Number.isNaN(n));
    if (pcts.length) {
      const p = Math.max(...pcts);
      if (p <= 5) return r("ACCEPTABLE", "INFO", `Increases capped at ${p}%.`, hit);
      if (p <= 7) return r("FALLBACK", "LOW", `Increases capped at ${p}%. Playbook wants 5%.`, hit);
      return r("ESCALATE", "MEDIUM", `Increases capped at ${p}%, above the 7% limit.`, hit);
    }
    return r("ESCALATE", "MEDIUM", "Vendor can raise prices with no cap.", hit, 0.7);
  },

  AUDIT_RIGHTS(d) {
    const hit = d.sentences.find((s) => /\baudit|inspect/i.test(s.text) && /(records|compliance|security|controls|books)/i.test(s.text));
    if (hit) return r("ACCEPTABLE", "INFO", "Customer has audit or inspection rights.", hit);
    return r("FALLBACK", strict(d) ? "MEDIUM" : "LOW", "No audit rights. Fallback: accept SOC 2 report annually.", null, 0.75);
  },
};

function cap(s: string) {
  return s.replace(/\b[a-z]/g, (c) => c.toUpperCase());
}

export const PLAYBOOK: ClauseDef[] = [
  { key: "LIABILITY_CAP", title: "Limitation of Liability", preferred: "Cap ≥ 12 months fees; data breach and confidentiality uncapped or super-capped", fallback: "Cap ≥ 12 months fees without carve-outs", unacceptable: "Cap < 12 months fees", suggestion: "Each party's aggregate liability shall not exceed the fees paid or payable in the twelve (12) months preceding the claim, except that this cap shall not apply to breaches of Section [Confidentiality] or [Data Security], which shall be subject to a separate cap of three times (3x) such fees." },
  { key: "INDEMNITY", title: "Indemnification", preferred: "Vendor defends and indemnifies for IP infringement and data breach", fallback: "Vendor indemnity without explicit IP coverage", unacceptable: "Customer-only or no indemnity", suggestion: "Provider shall defend, indemnify and hold harmless Customer from any third-party claim alleging that the Services infringe or misappropriate any intellectual property right." },
  { key: "DATA_PROTECTION", title: "Data Protection / DPA", preferred: "DPA incorporated by reference", fallback: "Compliance with data protection laws stated", unacceptable: "No DPA when personal data is processed", suggestion: "The parties shall comply with the Data Processing Addendum attached as Exhibit [X], which is incorporated into this Agreement." },
  { key: "SECURITY_OBLIGATIONS", title: "Security Obligations", preferred: "Defined safeguards, SOC 2 / ISO 27001 maintained", fallback: "General industry-standard safeguards", unacceptable: "None on a high-risk vendor", suggestion: "Provider shall maintain administrative, physical and technical safeguards consistent with ISO/IEC 27001 or SOC 2 and provide its current SOC 2 Type II report annually." },
  { key: "BREACH_NOTIFICATION", title: "Breach Notification", preferred: "≤ 72 hours", fallback: "≤ 7 days or \"without undue delay\"", unacceptable: "No deadline or > 7 days", suggestion: "Provider shall notify Customer in writing within seventy-two (72) hours after becoming aware of a Security Incident affecting Customer Data." },
  { key: "TERMINATION_CONVENIENCE", title: "Termination for Convenience", preferred: "Customer may terminate on ≤ 90 days notice", fallback: "Exit at renewal only", unacceptable: "Vendor-only right", suggestion: "Customer may terminate this Agreement for convenience on thirty (30) days written notice." },
  { key: "AUTO_RENEWAL", title: "Auto-Renewal", preferred: "No auto-renew, or ≤ 30 days notice", fallback: "≤ 90 days notice", unacceptable: "> 90 days notice", suggestion: "This Agreement renews for successive one-year terms unless either party gives notice of non-renewal at least thirty (30) days before the end of the then-current term." },
  { key: "GOVERNING_LAW", title: "Governing Law", preferred: "Texas, Delaware or New York", fallback: "Another US state", unacceptable: "Non-US law", suggestion: "This Agreement is governed by the laws of the State of Texas, without regard to its conflict of laws principles." },
  { key: "CONFIDENTIALITY", title: "Confidentiality", preferred: "Mutual, ≥ 3 years, trade secrets indefinite", fallback: "< 3 years", unacceptable: "Missing", suggestion: "Obligations under this Section survive for five (5) years after termination, and for trade secrets for as long as they remain trade secrets." },
  { key: "DATA_USE", title: "Use of Customer Data", preferred: "Customer owns its data; vendor uses it only to provide the service", fallback: "Aggregated/de-identified use for service improvement", unacceptable: "Training or any-purpose use", suggestion: "Provider shall use Customer Data solely to provide the Services and shall not use Customer Data to train or improve any machine learning model." },
  { key: "UNILATERAL_AMENDMENT", title: "Amendments", preferred: "Written amendment signed by both parties", fallback: "-", unacceptable: "Vendor may change terms by posting", suggestion: "This Agreement may be amended only by a written instrument signed by authorized representatives of both parties." },
  { key: "SUBPROCESSORS", title: "Subprocessors", preferred: "Notice of new subprocessors with right to object", fallback: "Subprocessor list without notice", unacceptable: "Unrestricted, no notice", suggestion: "Provider shall give Customer at least thirty (30) days notice before engaging any new Subprocessor, and Customer may object on reasonable data protection grounds." },
  { key: "INSURANCE", title: "Insurance", preferred: "Cyber liability ≥ $5M", fallback: "Cyber liability ≥ $2M", unacceptable: "No cyber coverage on a high-risk vendor", suggestion: "Provider shall maintain cyber liability and technology errors & omissions insurance of at least $5,000,000 per claim." },
  { key: "SERVICE_LEVELS", title: "Service Levels", preferred: "≥ 99.9% uptime with credits", fallback: "≥ 99.5%", unacceptable: "< 99.5% for a critical service", suggestion: "Provider shall make the Services available 99.9% of each calendar month, excluding scheduled maintenance, with service credits per Exhibit [X]." },
  { key: "PRICE_INCREASE", title: "Price Increases", preferred: "≤ 5% or CPI", fallback: "≤ 7%", unacceptable: "Uncapped", suggestion: "Fees may increase upon renewal by no more than the lesser of five percent (5%) or CPI." },
  { key: "AUDIT_RIGHTS", title: "Audit Rights", preferred: "Audit right on reasonable notice", fallback: "Annual SOC 2 in lieu of audit", unacceptable: "No audit and no SOC 2 on a high-risk vendor", suggestion: "Upon thirty (30) days notice and no more than annually, Customer may audit Provider's compliance with its security obligations." },
];

const VENDOR_TERMS = ["provider", "vendor", "supplier", "licensor", "contractor", "service provider", "seller", "processor"];
const CUSTOMER_TERMS = ["customer", "client", "licensee", "buyer", "subscriber", "company"];

function termsRe(terms: string[]): RegExp {
  return new RegExp(terms.map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|"), "i");
}

/**
 * Reviews contract text against the playbook. Pure and deterministic: same text,
 * same context, same playbook version → same findings.
 */
export function reviewContract(text: string, ctx: ReviewContext): Finding[] {
  const d: Doc = {
    text,
    sentences: splitSentences(text).filter((s) => !s.isHeading),
    ctx,
    vendorRe: termsRe([...VENDOR_TERMS, ...(ctx.vendorTerms ?? []).filter((t) => t.length > 2)]),
    customerRe: termsRe(CUSTOMER_TERMS),
  };
  return PLAYBOOK.map((c) => {
    const res = evaluators[c.key]!(d);
    return {
      key: c.key,
      category: c.key === "DATA_PROTECTION" || c.key === "SUBPROCESSORS" ? "PRIVACY" : "LEGAL",
      title: c.title,
      outcome: res.outcome,
      severity: res.severity,
      rationale: res.rationale,
      citation: res.at ? cite(res.at, text) : null,
      suggestion: res.outcome === "ACCEPTABLE" ? undefined : c.suggestion,
      source: "RULE",
      confidence: res.confidence ?? 0.85,
    } satisfies Finding;
  });
}
