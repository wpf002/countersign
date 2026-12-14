# Market Analysis

As of December 2026. Prices are buyer-reported or vendor-published estimates; marked where estimated.

## Who Does What

| Vendor | Core job | Overlap with Countersign |
|---|---|---|
| Zip | Intake-to-procure orchestration | High since 2026. AI Contract Orchestration (Apr 2026) compares contracts to a playbook and drafts redlines. AI Risk Orchestration grew into full TPRM (Sept 2026). Intake agent flags data-claim discrepancies. |
| Vanta | Compliance automation | TPRM agent reads vendor security docs. Sells to security, not legal. |
| Whistic | Vendor security reviews | SOC 2 summaries flag exceptions with citations. Trust Center Exchange holds 12k+ vendor profiles. |
| Conveyor | Inbound questionnaires | Vendor side of the same exchange. Not a buyer-side review tool. |
| LegalOn, Spellbook, Ironclad | Contract review vs. playbook | Legal only. LegalOn ~$8k/user/yr (est.), Spellbook ~$99–199/user/mo (est.). No security or privacy review. |
| FortifyData | SOC 2 AI Auditor | SOC 2 reading only. |
| Comp AI | Compliance automation | $34M Series A (Sept 2026). Seller-side SOC 2 prep. |
| Vendr | SaaS pricing and negotiation | Price, not risk. |

## What Countersign Still Does That Others Don't

- Legal, security and privacy findings in one gate, each quoting the source document verbatim.
- Questionnaire answers checked against the SOC 2 (a YES the report contradicts is a finding).
- Cycle time split into active review, internal queue, vendor wait and final sign-off. Most tools report one total.
- Kill criteria and gold-set evals built into the pilot.

## Where The Gap Closed

Zip's 2026 releases cover playbook review and TPRM inside the system buyers already run. The pitch shifts from "Zip doesn't review" to "Countersign is the review layer with citations and an eval trail, and it exports into Zip or ServiceNow."

## Gaps To Close Next

| Gap | Why |
|---|---|
| CUEC extraction from SOC 2 | Bitsight's 2026 guide calls out complementary user entity controls as the part reviewers miss. |
| Bridge letter handling | Covers the gap between the SOC 2 period end and today. It's a management assertion; flag it as such. |
| Tracked-changes redlines | Zip and LegalOn ship them. Countersign offers fallback language only. |
| Trust-center import | Whistic's exchange means vendors expect to share a profile, not re-upload. |

## Cycle-Time Benchmarks

Public data is thin. HICX (2021): 63% of buyers say supplier onboarding takes 15–28 days. Legal redlines alone run about 14 days. Sequential reviews are the most cited cause of delay, which supports opening reviews in parallel and tracking vendor wait apart from internal time.

## Sources

- businesswire.com: Zip AI Contract Orchestration and AI Risk Orchestration releases (2026)
- venturebeat.com: Zip agents and MCP (2026)
- procurementmag.com, sdcexec.com: Zip coverage
- whistic.com blog, whistichelp.zendesk.com: SOC 2 summarization, Trust Center Exchange
- bitsight.com: 2026 SOC 2 review guide
- fortifydata.com: AI Auditor
- siliconangle.com: Comp AI Series A
- spellbook.com: pricing and comparison pages
- conveyor.com blog, complyjet.com, pagecrawl.io, complianceaiscout.com, hackceleration.com: market roundups
- upguard.com, safe.security: vendor onboarding and approval guides
- stealthagents.com: procurement cycle-time statistics (cites HICX 2021)
