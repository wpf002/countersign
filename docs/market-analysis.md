# Market Analysis

As of December 2026. Prices are buyer-reported or vendor-published. Estimates are marked.

## Market

Mordor Intelligence puts third-party risk management at $10.6B in 2026, growing to $20.7B by 2031 (14.3% CAGR). That's a single firm's estimate. GigaOm's February 2026 TPRM Radar covers Bitsight, Mitratech Prevalent, UpGuard, SecurityScorecard, OneTrust, ProcessUnity, LogicGate and NAVEX.

## Competitors

| Vendor | Core job | Strength | Where Countersign differs |
|---|---|---|---|
| Zip | Intake-to-procure | AI Contract Orchestration (Apr 2026) compares contracts to a playbook and drafts redlines. AI Risk Orchestration became full TPRM (Sept 2026). The intake agent flags data-claim discrepancies. | Cycle-time split by bucket, verbatim citation on every finding, eval and kill criteria. Runs alongside Zip. |
| Mitratech Prevalent | Enterprise TPRM lifecycle | GRC, ESG and infosec in one platform. Gartner 4.2 (124 ratings). | Lighter: no questionnaire library to maintain. Countersign reads the vendor's actual evidence. |
| UpGuard | Vendor risk for mid-market | Outside-in scanning plus questionnaires. G2 4.5 (~725 reviews). Reviewers ask for more questionnaire flexibility. | No outside-in scanning (roadmap v2.0). Questionnaire is sized to the tier automatically. |
| SecurityScorecard | External security ratings | Rates 12M+ companies. 22k+ customers. | Ratings are an input. Countersign makes the approval decision. |
| OneTrust TPM | Privacy and GRC suite | Suite integration, Third-Party Risk Exchange with external ratings feeds. Gartner 4.0–4.3. | Single-purpose and faster to deploy. No suite lock-in. |
| Vanta, Drata | Compliance automation | TPRM agents read vendor security docs. Sold to security teams. | Covers legal and privacy in the same gate. |
| Whistic | Vendor security reviews | SOC 2 summaries flag exceptions with citations. Trust Center Exchange has 12k+ profiles. | Adds the questionnaire-vs-SOC 2 contradiction check and the contract review. |
| LegalOn, Spellbook, Ironclad | Contract review against a playbook | Mature redlining. LegalOn ~$8k/user/yr (est.), Spellbook ~$99–199/user/mo (est.). | Security and privacy in the same decision. Word redline export in v1.0. |
| Vendr | SaaS pricing and negotiation | Price benchmarks | Risk, not price. |

## Feature Matrix

M = Countersign matches, E = exceeds, G = gap.

| Capability | Typical leader | Countersign v1.0 | |
|---|---|---|---|
| Risk-based tiering at intake | Zip, Prevalent | Policy-versioned tiers with stated reasons | M |
| Parallel reviews with SLAs | Zip | Parallel lanes, SLA sweep, reminders | M |
| Contract review against a playbook | Zip, LegalOn | 16 clauses, verbatim quotes, playbook fallback language | M |
| Tracked-changes redline | LegalOn, Ironclad | Word `.docx` with tracked deletions and insertions | M |
| SOC 2 extraction | Whistic, Vanta | Type, period, opinion, exceptions, per-CUEC, carve-outs, bridge letters | E |
| Questionnaire vs. evidence cross-check | Zip intake agent | YES answers checked against SOC 2 exceptions | M |
| Vendor portal | All | Token link, sized questionnaire, uploads, Q&A | M |
| Vendor registry and reassessment | Prevalent, UpGuard | Standing, residual risk, reassess dates, one-click reassessment, CSV export | M |
| Cycle time by cause | None found | Active, queue, vendor wait, sign-off | E |
| Measured AI accuracy | None found | Gold-set precision and recall, live reviewer agreement, kill criteria | E |
| Outside-in security ratings | SecurityScorecard, UpGuard, Bitsight | Not built | G |
| SSO and SCIM | All enterprise tools | Demo sign-in only | G |
| Questionnaire standards (SIG, CAIQ) | Prevalent, OneTrust | Own 16-control set | G |
| Integrations (Slack, Jira, Zip, ServiceNow) | Zip | Outbox with Slack, email and Jira-shaped payloads, no live delivery | G |

## What Countersign Still Does That Others Don't

- Every finding quotes the source document, and AI findings without a verbatim quote are dropped.
- Cycle time is split by cause, so vendor wait is never counted as internal delay.
- Precision, recall and kill criteria are built in, so the pilot can fail on evidence.

## Where The Gap Closed

Zip's 2026 releases cover playbook review and TPRM inside a system buyers already run. The pitch changes from "Zip doesn't review" to "Countersign is the review layer with citations and an eval trail, and it exports into Zip or ServiceNow."

## Cycle-Time Benchmarks

Public data is thin. HICX (2021): 63% of buyers say supplier onboarding takes 15–28 days. Legal redlines alone run about 14 days. Sequential reviews are the most cited cause of delay.

## Sources

- [Mordor Intelligence: TPRM market](https://www.mordorintelligence.com/industry-reports/third-party-risk-management-market)
- [GigaOm Radar for TPRM (Bitsight reprint)](https://portal.gigaom.com/reprint/gigaom-radar-for-third-party-risk-management-v1-bitsight-technologies)
- [Mitratech: top TPRM solutions 2026](https://mitratech.com/resource-hub/blog/best-tprm-software-solutions/) (vendor-authored)
- [GBHackers: TPRM buyer's guide 2026](https://gbhackers.com/tprm-tools-buyers-guide/)
- [Gartner Peer Insights: OneTrust TPM alternatives](https://www.gartner.com/reviews/product/onetrust-third-party-management/alternatives)
- [G2: UpGuard Vendor Risk reviews](https://www.g2.com/products/upguard-vendor-risk/reviews)
- [G2 Learn Hub: best TPRM software](https://learn.g2.com/best-third-party-risk-management-software)
- [Vanta: TPRM in 2026](https://www.vanta.com/resources/best-tprm-software-in-2026-the-shift-to-continuous-monitoring) (vendor-authored)
- [Drata: best TPRM platforms](https://drata.com/learn/compare/best-third-party-risk-management-platforms) (vendor-authored)
- [Safe Security: top enterprise TPRM platforms 2026](https://safe.security/resources/blog/the-top-10-enterprise-tprm-platforms-in-2026/)
- businesswire.com: Zip AI Contract Orchestration and AI Risk Orchestration releases (2026)
- venturebeat.com: Zip agents and MCP (2026)
- [Zip + Ironclad integration](https://ironcladapp.com/product/integrations/zip)
- whistic.com blog and help center: SOC 2 summarization, Trust Center Exchange
- fortifydata.com: AI Auditor. siliconangle.com: Comp AI Series A.
- spellbook.com pricing pages. conveyor.com, complyjet.com, upguard.com, safe.security: market roundups.
- stealthagents.com: procurement cycle-time statistics (cites HICX 2021)
