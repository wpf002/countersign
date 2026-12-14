# Countersign

Vendor approvals with legal, security and privacy review in one place. A requester fills in a five-minute intake. Countersign tiers the vendor, opens the reviews in parallel, reviews the MSA against your playbook, reads the SOC 2, cross-checks the vendor's questionnaire, and produces an approval package with citations, exceptions and a reassessment date. Every finding is a recommendation. A named person makes every decision.

This is v1.0. Roadmap, research and UX review are in [docs/](docs/roadmap.md). Its job in the pilot is to prove or kill one claim: **centralized intake, risk-based routing and assisted legal/security review cut time-to-approve without missing more risk.**

## Where It Sits

| | Zip | Vendr | Countersign |
|---|---|---|---|
| Core job | Intake-to-procure orchestration | SaaS price benchmarks and negotiation | The legal + security + privacy review itself |
| Price (buyer-reported) | ~$27k–$215k/yr, median ~$80–89k | ~$36k–$120k/yr | – |
| MSA review vs. playbook | Playbook comparison + redlines (2026) | Service-led | Clause-by-clause with verbatim citations and fallback language |
| SOC 2 reading | TPRM risk review (2026) | Collects it | Period, type, opinion, exceptions, each CUEC, carve-outs, bridge letters |
| Questionnaire cross-check | Intake discrepancy flags | No | Flags YES answers the SOC 2 contradicts |
| Cycle time split | Total | Total | Active review / internal queue / vendor wait / final sign-off |

Positioning: run alongside Zip or ServiceNow as the review layer, not a replacement. Export approvals as a ticket. Full comparison and sources: [docs/market-analysis.md](docs/market-analysis.md).

## Quick Start

```bash
# 1. Repo
git clone git@github.com:wpf002/countersign.git && cd countersign

# 2. Everything else (checks prereqs, writes .env, creates the DB, installs, migrates, seeds)
./scripts/bootstrap.sh

# 3. Run
pnpm dev
```

Web: http://localhost:3000 · API: http://localhost:4000

Port 4000 taken? `API_PORT=4010 API_URL=http://localhost:4010 pnpm dev` (turbo passes both through).

Needs Node 20+, pnpm 10, Postgres 16 (`brew install postgresql@16 && brew services start postgresql@16`).

Set `ANTHROPIC_API_KEY` in `.env` to add Claude's second opinion on contracts. Without it, the rule engine runs alone.

## Demo Walkthrough

Sign in at `/login` as any seeded person. Demo sign-in is on outside production; set the `OIDC_*` variables to add single sign-on.

1. **Dana (Requester)** → New Request. Tick "Our customers' data" and watch the review path flip to Elevated with the reasons listed.
2. **Leo (Legal)** → Brightline HR. The MSA is already reviewed: each flagged clause quotes the contract and offers playbook language. Accept one, Disagree with another. Disagreements become eval labels.
3. **Sam (Security)** → Lumora Cloud. Qualified Type I SOC 2 from 2025: stale, Type I and qualified are all flagged. Invite the vendor and open the link it gives you in a private window.
4. **Vendor portal** → answer the questionnaire (sized to the tier) and upload a SOC 2. The security review leaves vendor-wait on its own and the findings re-run.
5. **Eve (Executive)** → only she can accept a Critical finding, and her sign-off waits for every other review.
6. **Priya (Procurement)** → Approve Vendor unlocks only when the gate is clear. Then open the Approval Package (print to PDF or download Markdown).
7. **Metrics** → live vs. baseline by tier, where time goes, kill criteria, and gold-set + live reviewer agreement.
8. **Vendors** → every vendor's standing, residual risk, reassessment date and next evidence expiry. Priya can Reassess a vendor in one click or Export CSV.
9. **Documents tab** on any request → the extracted text with every finding highlighted in place.
10. **Leo** → Brightline HR → Redline downloads a Word file with the playbook changes as tracked changes.
11. **Dana** → Withdraw any open request she raised.
12. **Bell** next to your name → messages sent to you or your review team since you last looked.

Press ⌘K anywhere to jump to a page or request.

## What's In Here

```
packages/core     Pure TypeScript, no I/O. Tiering policy, 16-clause MSA playbook,
                  SOC 2 extraction, questionnaire cross-check, cycle-time math,
                  approval gate, package builder, eval harness, AI guardrails.
apps/api          Fastify + Prisma 7 (pg adapter) + Postgres. Service layer, auth,
                  vendor portal, uploads (PDF/DOCX/TXT), outbox, SLA sweep.
apps/web          Next.js 15. Dashboard, intake with live triage, request workbench,
                  queue, vendor registry, document reader, vendor portal, metrics,
                  approval package, outbox, command palette.
fixtures/         Sample MSAs, SOC 2 excerpts, gold labels, synthetic 24-case baseline.
```

### How Time Is Measured

Every task status change is an event. Elapsed time is split into one bucket per instant, so buckets always sum to elapsed: someone actively reviewing > a task sitting in an internal queue > everything open is waiting on the vendor > reviews done, waiting on final sign-off. Executive sign-off doesn't count as "queued" until the reviews before it are done. If vendor wait passes 60% of elapsed time, the kill criterion trips: the delay isn't ours to fix.

### How AI Is Kept Honest

- The rule engine is authoritative and deterministic (same text + context + playbook version → same findings).
- Claude is optional and runs after upload. Its findings are kept only where it **disagrees** with the rules.
- Every AI quote must exist verbatim in the document (whitespace and smart-quote tolerant) or the finding is dropped and logged.
- The contract goes in as untrusted data; text addressed to the model is reported as an `INJECTION_ATTEMPT` finding.
- Reviewer Accept/Disagree/Add Finding actions are the live labels for precision, high-severity recall and acceptance rate.

### Security Notes

- Signed, httpOnly, SameSite=Lax session cookie (12h). State-changing requests from any other Origin are refused.
- Role checks on every task, finding and exception. Requesters see status only, never findings or audit.
- Critical findings need executive risk acceptance. Exceptions max out at 12 months.
- Vendor portal uses a 256-bit random token stored as a SHA-256 hash, 30-day expiry, rate limited. Tokens are redacted from the Outbox view.
- Uploads: 15 MB cap, type decided by magic bytes, not the client's mimetype. SHA-256 recorded for every version.
- Append-only audit log of every action, including SSO sign-ins.
- SSO: OIDC authorization code flow with PKCE, state and nonce, ID token verified against the issuer's keys. Unverified emails are refused. `NODE_ENV=production` won't start without `OIDC_ISSUER` or with `DEMO_LOGIN=true`.
- Documents: bytes and extracted text are AES-256-GCM encrypted in Postgres with `FILE_ENCRYPTION_KEY` (`openssl rand -base64 32`). Losing the key loses the documents.

**Before real contracts go in:** move document bytes to object storage, put the LLM call under zero-retention terms, and get the design partner's infosec sign-off.

### Delivery

The API drains the Outbox every 15 seconds. Each channel sends only when configured; otherwise its messages wait in the Outbox.

| Channel | Variable |
|---|---|
| Slack | `SLACK_WEBHOOK_URL` |
| Email | `SMTP_URL` (`smtps://user:pass@host`), `MAIL_FROM` |
| Ticket | `TICKET_WEBHOOK_URL`, optional `TICKET_WEBHOOK_TOKEN` (sent as a bearer token). Receives the approval ticket JSON. |

Failures retry with backoff (1 minute doubling to 1 hour) and stop after 5 attempts. Admins requeue from the Outbox page.

### Single Sign-On

Register `http://localhost:3000/api/auth/oidc/callback` (or `${WEB_ORIGIN}/api/auth/oidc/callback`) as the redirect URI with your identity provider, then set `OIDC_ISSUER`, `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET`. People who sign in for the first time become requesters; an admin changes roles.

## Scripts

| Command | Does |
|---|---|
| `pnpm dev` | API + web with reload |
| `pnpm test` | Core unit tests + API integration tests (needs Postgres) |
| `pnpm db:seed` | Wipe and reseed demo data |
| `pnpm db:migrate` | New migration after a schema change |

## Running The Pilot

1. Get 20–30 past approvals from the design partner. Admin can POST them to `/api/admin/baseline` as CSV (`reference,vendor,tier,submitted_at,closed_at,vendor_wait_days,reviewer_minutes,clarification_rounds`), replacing the synthetic set.
2. Replace `packages/core/src/contract.ts` playbook positions with theirs, and `fixtures/gold-labels.json` with 20–30 contracts their lawyers label.
3. Shadow mode on historical contracts, then 15–20 live requests.
4. Read Metrics. Targets: Fast Lane −40% median elapsed, others −20%, reviewer minutes −30%, high-severity recall ≥ 90%, precision ≥ 70%, zero critical misses, ≥ 70% of findings kept.

## Not Built Yet

Trust-center import, SIG/CAIQ mapping, ERP/CLM sync (approvals post as a Jira-shaped ticket to a webhook instead), OCR for scanned PDFs, object storage for documents, multi-tenant isolation.
