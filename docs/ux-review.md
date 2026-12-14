# UX Review

As of December 2026. Countersign's UI measured against WCAG 2.2 AA (what enterprise and public-sector buyers increasingly name in procurement), common enterprise-app patterns, and the competitors in [market-analysis.md](market-analysis.md).

## Accessibility (WCAG 2.2 AA)

| Criterion | Status | Evidence |
|---|---|---|
| 1.4.3 Text contrast | Pass | Light: body 15.1:1, muted 5.1:1 on page and 5.8:1 on cards, semantic colors 5.1–6.8:1. Dark: muted 5.7:1, semantic 6.8–8.7:1. Button text 9.1:1 light, 8.5:1 dark. |
| 1.4.11 Non-text contrast | Fixed in v1.0 | Input, chip, checkbox and switch borders were 1.79:1. A new `--control-border` token gives 4.0:1 light and 3.5:1 dark. |
| 2.1.1 Keyboard | Pass | Chips use real inputs, table rows are full-row links, the palette has arrow-key navigation, modals trap focus and close on Escape |
| 2.4.1 Bypass blocks | Fixed in v1.0 | Skip To Content link before the sidebar |
| 2.4.7 / 2.4.11 Focus visible, not obscured | Pass | 2px focus ring on every control. No sticky element covers content. |
| 2.5.8 Target size (24px) | Pass | Smallest control is 30px (`.btn.sm`). Touch devices get 44px through a `pointer: coarse` rule. |
| 1.1.1 Text alternatives for charts | Pass | Bars, meters, gate ring and cycle bars carry `role="img"` or `role="meter"` with values in the label |
| 2.3.3 Motion | Pass | Every animation is disabled under `prefers-reduced-motion` |
| 4.1.2 Name, role, value | Pass | Tabs use `tablist` and `aria-selected`, filters use `aria-pressed`, progress uses `progressbar` |

## Enterprise-App Patterns

| Pattern | Standard | Countersign | Status |
|---|---|---|---|
| Filter state survives back and refresh | Linear, Jira, Zip keep filters in the URL | Requests and Vendors filters live in `?show=` | Fixed in v1.0 |
| Bulk export | Every TPRM tool exports the vendor list | Vendors → Export CSV, with formula-safe cells | Added in v1.0 |
| Destructive actions apart from confirm | Common pattern | Reject sits apart from Approve. Withdraw is quiet when a decider is viewing. | Pass |
| Command palette | Linear, Vercel | ⌘K across pages and requests | Pass |
| Evidence next to the finding | Whistic, LegalOn | Show In Document highlights the quote in the reader | Pass |
| Empty states with a next action | Common pattern | Every empty state has a button | Pass |
| Optimistic saves with rollback | Linear | Finding actions update the card at once. A failed save reloads the request and shows the error. | Fixed in v1.1 |
| Mobile layout | Most review tools are desktop-first | Sidebar becomes a top bar. Requests, Vendors and Queue tables become labeled cards under 720px. | Fixed in v1.1 |
| Saved views and column choice | Prevalent, OneTrust | Fixed columns, three filters | Gap, v1.2 |
| In-app notifications | Zip, Ironclad | Bell with unread count, tray fed by the outbox (your email plus your role channel) | Fixed in v1.1 |

## Against Competitors

- **Zip**: richer intake builder and approval-chain editor. Countersign's intake is fixed and policy-driven, which is faster for requesters but not configurable.
- **Prevalent, OneTrust**: dense, configurable dashboards. Countersign shows fewer numbers on purpose, each tied to a pilot target.
- **Whistic**: comparable SOC 2 summary with citations. Countersign adds the reader view with every finding highlighted in place.
- **UpGuard**: G2 reviewers ask for more questionnaire flexibility. Countersign sizes the questionnaire to the tier, so vendors answer fewer questions, but it can't be customized yet.

## Next UX Work

1. Saved views on Vendors (risk, tier, standing).
2. Optimistic updates for review decisions and exceptions, matching finding actions.
3. Links from a notification to the request it's about.

## Sources

- [Siteimprove: WCAG 2.1 vs 2.2](https://www.siteimprove.com/blog/wcag-21-vs-wcag-22/)
- [DesignRush: WCAG 2.2 for enterprise software (2026)](https://news.designrush.com/wcag-2-2-enterprise-web-accessibility-2026)
- [Accessible.org: SaaS accessibility](https://accessible.org/saas/)
- [Baymard: SaaS benchmark](https://baymard.com/blog/saas-benchmark)
- [G2: UpGuard Vendor Risk reviews](https://www.g2.com/products/upguard-vendor-risk/reviews)
- Contrast ratios computed from `apps/web/app/globals.css` tokens with the WCAG relative-luminance formula.
