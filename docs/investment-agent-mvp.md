# AIWholesail: agent-first investment workspace (MVP increment 1)

## What this changes

- `/app/agents`: authenticated workspace with Fix & Flip, Wholesaling and Market Intelligence. All three share an explicitly selected location, investment criteria, optional property, and recent session context. Market-specific action starters are free to display; a research call produces evidence-driven next actions. Clicking a property lead transfers its address to any of the three agents.
- `/api/ai/investment/research`: read-only, direct Perplexity Agent API path (not Sonar or a Zillow scraper). It returns plain research, linked sources, candidate properties and follow-up actions. The provider interface is injected for unit tests, and another adapter can implement the same response contract.
- Editable deterministic USD underwriting worksheet: flip profit, ROI on total cost, +/-10% ARV sensitivity, wholesale buyer maximum and maximum contract offer. Inputs are provided explicitly by the investor; model estimates are not automatically accepted.
- Existing landing page, public pSEO pages, Stripe/RevenueCat, authentication, legacy search and existing calculators remain unchanged. `/app/search` keeps legacy search available (including when the workspace becomes the default). `/app?mode=...` and `/app?zpid=...` retain the old search behavior.

## Configuration & rollout (do not commit real keys)

1. Review the branch and pass GitHub CI (typecheck/build, backend and frontend library tests, SEO and migration guards).
2. In staging, run existing migrations including 038 and verify `investment_research_quota` access using the app role. Ensure the existing migration tracker has not incorrectly marked new migrations as already applied.
3. Set `PERPLEXITY_API_KEY` in the backend secret environment and `INVESTMENT_AGENT_ENABLED=true`. Set an explicit provider project spending limit and monitor it. Set `INVESTMENT_MONTHLY_RUN_LIMIT=300` initially (global monthly provider-attempt cap; tune from actual trial economics).
4. Rebuild frontend with `VITE_INVESTMENT_AGENT_HOME=true` after smoke tests. Until then, Agents is accessible from navigation at `/app/agents`, and `/app` stays the existing search. No production changes are made by this branch.
5. Test real market research for at least two markets, all three agents, a no-evidence query, provider timeout/rate-limit, an expired trial, one eligible trial and one paid test account. Verify actual source URLs, dates, property claims, provider cost and query relevance. Review privacy and vendor data terms before production rollout.
6. Rollback: set `INVESTMENT_AGENT_ENABLED=false`, remove `VITE_INVESTMENT_AGENT_HOME=true` and rebuild. Existing scraper integrations remain available for legacy features; do not cancel them until dependency inventory and replacement acceptance tests pass.

## Budget and safety boundaries

- Direct documented Perplexity Agent API: `POST /v1/agent`, `openai/gpt-6-luna`, web search only, fast search, maximum 3 tool calls, four steps, 3,000 output tokens, 2,500 search tokens, 500 per page, 45s request timeout; no automatic retries, browser, messaging or transactions. Provider docs: https://docs.perplexity.ai/docs/agent-api/quickstart and https://docs.perplexity.ai/docs/agent-api/output-control.
- Atomic database admission limits (UTC): global 300 attempted calls/month by default, trial 3/account/day even if trialing Elite, Pro 10/day, Elite 20/day. Per process max 8 inflight and 1 per account. DB failure rejects calls. Attempts count even on failed or aborted calls to limit potentially billable work. The bounded in-memory cache is account-scoped and five minutes; duplicate completed requests do not incur another provider call. These controls bound attempts, not an absolute dollar budget. Actual cost depends on provider usage and rates; the provider budget is required for hard billing control. Provider-reported USD cost, when available, is recorded in the existing LLM ledger.
- Provider research and user-supplied context are not verified facts. Do not treat public web search as a complete MLS feed; confirm active status, comparables, ownership, condition, and legal constraints independently. An ungrounded response is rejected; candidate links must match an actual returned web-search source URL. Research is not an offer, appraisal, or legal/financial advice. Do not collect private contacts or target by protected traits.
- Session context is in memory and cleared when the account or applied location changes. No persistent new-agent chat history, scheduled monitoring, or automated transactions in this increment.

## Acceptance gates and follow-up

- [ ] CI build/typecheck and all legacy SEO, migration, billing and API tests pass.
- [ ] Live staging API key and migration verified; integration returns structured results and actual source links, not mock output.
- [ ] Browser QA for desktop/mobile, keyboard navigation, shared location/property context, clickable recommendations, cancellation, expired/subscribed/trial flows.
- [ ] Compare provider accuracy and actual dollars per completed research turn before changing tier limits or removing Scrape.do/ScrapingBee.
- [ ] Add licensed structured data/comparable-sale adapters, durable saved research/shortlists, maps for verified coordinates, funnel activation analytics, and monitoring as separately scoped increments. No automatic monitoring or licensed listing integration is claimed by this increment.
