# Product Research

As of December 2026.

## Problem

A new SaaS vendor needs sign-off from legal, security, privacy, procurement and sometimes finance and an executive. Each team works from its own inbox, so reviews run one after another. HICX (2021) found 63% of buyers take 15–28 days to onboard a supplier. Legal redlines alone run about 14 days. Most of that time is waiting, either on the vendor or in an internal queue, and most tools report a single total, so nobody can tell which is which.

## Users

| Role | Job | What they need from Countersign |
|---|---|---|
| Requester | Get a tool approved | Five-minute intake, status, a reason when it's rejected, the option to withdraw |
| Procurement | Own the decision and the vendor record | One gate, approve or reject, reassess on schedule, export the registry |
| Legal | Get the MSA to playbook | Clause findings quoted from the contract, playbook language, a Word redline |
| Security | Decide whether the evidence holds up | SOC 2 facts, exceptions, CUECs, carve-outs, bridge letters, questionnaire contradictions |
| Privacy | Check data handling | DPA and data-use clauses, subprocessors |
| Executive | Accept critical risk | Only critical findings and elevated requests, last in line |
| Vendor | Send what's asked once | A portal with a sized questionnaire and uploads, no account needed |

## What Reviewers Check In A SOC 2

Practitioner guides (Bitsight 2026, Deloitte, BerryDunn, Warren Averett, Linford) agree on these checks. Countersign's status for each:

| Check | Countersign |
|---|---|
| Report type (Type I vs Type II) | Flagged |
| Audit period and age | Flagged at 90 days (bridge letter) and 365 days (stale) |
| Bridge letter covering the gap | Accepted when on file and current. Labelled a management assertion. |
| Opinion ("except for…", qualified, adverse) | Critical finding |
| Exceptions in tests of controls | One finding per exception, cross-checked against questionnaire YES answers |
| Subservice orgs under the carve-out method | One finding per carved-out org asking for its own SOC 2 |
| CUECs | One finding per CUEC asking for the internal owner |
| Record the review with an owner and a next-check date | Approval package and the Vendors registry reassessment date |

## Product Bet

Countersign is the review layer. It doesn't replace intake-to-procure (Zip, Coupa) or continuous monitoring (SecurityScorecard, Bitsight). It reads the documents, cites the source text for every finding, tracks where the days go, and hands a signed package back to the system of record.

## Pricing Hypothesis

TPRM tools price per vendor, per portfolio or per module, and most require a quote. Zip runs about $27k–$215k/yr (buyer-reported), Vendr about $36k–$120k/yr, and LegalOn about $8k per user per year (estimate). Countersign's buyer is the procurement or GRC lead, priced per reviewed vendor per year so cost tracks the work saved. Starting point to test with a design partner: $15k/yr for 100 reviews. That's an estimate: under two LegalOn seats (~$16k) and under a fifth of Zip's ~$80k median, so it sells as an add-on, not a platform swap. Validate it in the pilot.

## Risks

| Risk | Mitigation |
|---|---|
| Zip's 2026 contract and TPRM agents cover the same ground | Sell into Zip customers as the review layer. Export to Zip via ticket today, API next. |
| Rule engine misses clauses on unusual paper | AI second opinion kept only where it disagrees, eval harness against gold labels, reviewer disagreements logged as labels |
| Buyers won't put contracts into a new tool | SSO, encrypted object storage and zero-retention LLM terms before real data (v1.1) |
| Vendor wait dominates cycle time | Kill criterion trips above 60% vendor wait. That's a signal the process problem isn't ours to fix. |

## Sources

- [Bitsight: How to review a vendor's SOC 2 report (2026)](https://www.bitsight.com/guides/how-to-review-vendor-soc-2-report-2026)
- [Deloitte: Reviewing third-party SOC reports (2025)](https://www.deloitte.com/content/dam/Deloitte/us/documents/risk/control-it-reviewing-third-party-soc-reports-2025.pdf)
- [BerryDunn SOC review checklist](https://www.berrydunn.com/uploads/1548/doc/SOC_Review_Checklist_4915954_1.pdf)
- [Warren Averett: vendor SOC report checklist](https://warrenaverett.com/insights/checklist-soc-report-review-vendor/)
- [Linford & Co: CSOCs and carve-outs](https://linfordco.com/blog/csocs-cloud-considerations-soc-audits/)
- [Compass IT: carve-out vs inclusive](https://www.compassitc.com/blog/subservice-organizations-in-soc-reports-carve-out-vs.-inclusive-method)
- [Mordor Intelligence: TPRM market size](https://www.mordorintelligence.com/industry-reports/third-party-risk-management-market)
- Cycle-time and pricing sources are listed in [market-analysis.md](market-analysis.md).
