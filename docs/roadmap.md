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

## v1.2 (Match The Leaders, Built)

| Area | Shipped |
|---|---|
| Playbook | Legal and admins edit clause text, thresholds and on/off per clause on the Playbook page. Check scores the draft on the gold set and lists every outcome it changes. Publish is refused when the draft would miss a gold escalation or drop precision below the bar. Each version is kept, findings and packages record the version used, and an old version can be loaded and republished. |
| Vendors | Sort any column, search by name, domain or reference, and choose columns. Each reviewer saves named views (filter, search, sort, columns), updates or deletes them, and the current state lives in the URL so links and refresh keep it. |

| Questionnaires | Vendors import a completed CAIQ v4 (CSV) on the portal. Answers map to our questions through CCM control IDs (`packages/core/src/caiq.ts`) and fill only blank questions; a mix of Yes and No on one control becomes Partial. |
| Evidence reuse | A new request for a vendor copies its newest current SOC 2, ISO 27001, pen test, insurance, BCP and bridge letter from earlier requests, skipping anything within 30 days of expiry, and re-runs the security review. |
| ServiceNow | Approval opens a record through the Table API and links its number on the request. The sweep reads its state back until it closes. |

| SIG Lite | Shared Assessments licenses the question set, so each organization uploads its own mapping (SIG question number to control) on Settings. Vendors then import their completed SIG Lite on the portal the same way as a CAIQ. |
| Trust-center import | Vendors upload the zip their trust center exports (SafeBase, Whistic and similar). Each PDF, DOCX or text file is added and typed from its title and opening text. Capped at 25 files and 60 MB unpacked. |
| Zip | With an API key on Settings, the sweep opens a review for each Zip security review awaiting approval (riskiest intake assumed, since Zip sends no data classification), links it, and posts the decision back as a comment on the Zip request. |

## v2.0 (Built)

| Area | Shipped |
|---|---|
| Outside-in signals | Scan Now checks the vendor's domain for TLS expiry, HSTS, SPF and DMARC (private addresses refused). Approved vendors are rescanned weekly and a worse result posts to Slack. Shown in the Signals column on Vendors. |
| Evidence expiry | 60, 30 and 7 days before a SOC 2, ISO 27001, insurance, pen test or bridge letter lapses, the vendor gets a fresh portal link to upload the new one. The upload closes the renewal. Shown as Requested on Vendors. |
| Multi-tenant | Admins manage the organization (name, email domains, sample rate, benchmark sharing) and its own Slack, ticket webhook, ServiceNow and Zip connections on Settings. Credentials are sealed with `FILE_ENCRYPTION_KEY`; the deployment's own Slack and ticket settings serve only the default organization. Operators add organizations with `create-tenant`. Every user, vendor, request, audit entry, outbox message, baseline and playbook version belongs to one organization. The Prisma client scopes every query to the caller's organization (`apps/api/src/tenancy.ts`) and refuses tenant data to anonymous callers. New SSO users join the organization that lists their email domain. Admins set the Fast Lane sample rate per organization. |
| Benchmarks | Metrics → Peers shows your median cycle time per tier and the share of flagged clauses signed as written next to the pooled figure for other organizations. Peer figures need at least three contributing organizations and never name them. An organization that turns sharing off sees no peer figures. |
