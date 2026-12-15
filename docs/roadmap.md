# Roadmap

Research behind each item: [product-research.md](product-research.md), [market-analysis.md](market-analysis.md), [ux-review.md](ux-review.md).

## v1.0 (Built)

| Area | Shipped |
|---|---|
| Intake and routing | Five-minute intake, policy-versioned tiers with reasons, parallel reviews with SLAs and reminders, random Fast Lane sampling |
| Legal | 16-clause MSA playbook, verbatim citations, playbook language, AI second opinion kept only on disagreement, Word redline with tracked changes |
| Security | SOC 2 type, period, opinion and exceptions. One finding per CUEC and per carved-out subservice org. Bridge letters accepted as management assertions. Questionnaire contradictions. |
| Vendor loop | Token portal, tier-sized questionnaire, uploads, Q&A, vendor-wait tracking |
| Decision | Approval gate, executive-only critical acceptance, exceptions capped at 12 months, reject, withdraw, approval package (print, Markdown, Jira-shaped ticket) |
| Vendor lifecycle | Registry with standing, residual risk, reassess-by date, next evidence expiry, one-click reassessment, CSV export |
| Measurement | Cycle time by cause, baseline comparison by tier, kill criteria, gold-set and live reviewer agreement |
| UI | Design system, ⌘K palette, document reader with highlighted findings, WCAG 2.2 AA fixes (skip link, control contrast, touch targets), URL-persisted filters |

Verified with core unit tests, API integration tests against Postgres, a production web build, and browser checks of each flow.

## v1.1 (Pilot Readiness, Built)

| Area | Shipped |
|---|---|
| Sign-in | OIDC code flow with PKCE, state and nonce (`openid-client`). First sign-in creates a requester. Production refuses to start without SSO and refuses demo sign-in. |
| Documents | Bytes in a private S3 bucket (server-side encrypted, 5-minute signed download URLs; production requires it). Extracted text AES-256-GCM encrypted, with key rotation through `FILE_ENCRYPTION_KEY_PREVIOUS` and a re-encrypt script. |
| OCR | Scanned PDFs read with poppler and tesseract, capped at 40 pages, labeled OCR Text in the reader |
| Delivery | Outbox worker every 15s: Slack webhook, SMTP email, ticket webhook. Exponential backoff from 1 minute to 1 hour, stops after 5 attempts. Admins requeue failures from the Outbox page. |
| Notifications | Bell with unread count and a tray fed by the outbox |
| UI | Optimistic finding actions with rollback. Requests, Vendors and Queue tables become labeled cards under 720px. |

## v1.2 (Match The Leaders)

| Area | Shipped |
|---|---|
| Playbook | Legal and admins edit clause text, thresholds and on/off per clause on the Playbook page. Check scores the draft on the gold set and lists every outcome it changes. Publish is refused when the draft would miss a gold escalation or drop precision below the bar. Each version is kept, findings and packages record the version used, and an old version can be loaded and republished. |
| Vendors | Sort any column, search by name, domain or reference, and choose columns. Each reviewer saves named views (filter, search, sort, columns), updates or deletes them, and the current state lives in the URL so links and refresh keep it. |

Remaining:

1. SIG Lite and CAIQ question mapping, so vendors can reuse existing answers.
2. Trust-center import (SafeBase, Whistic profiles) to skip re-uploads.
3. Live Zip and ServiceNow sync in place of the ticket payload.

## v2.0 (Exceed)

1. Outside-in signals (ratings feed or own scan) attached to the vendor record between reassessments.
2. Evidence-expiry automation: request the new SOC 2 from the vendor before the old one lapses.
3. Multi-tenant isolation and per-tenant policy.
4. Benchmarks across tenants: median cycle time by tier and clause acceptance rates.
