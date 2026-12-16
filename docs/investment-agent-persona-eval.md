# AIWholesail Agent — investor & wholesaler evaluation (2026-12-15)

Method: I acted as two users and walked their real workflows in a local build of PR #517
(branch `feat/investment-agents-mvp-20261214`), on a fresh clone, a fresh Postgres with all 39
migrations, and both the test-only fixture provider and the live Perplexity Agent API.

- **Investor (fix & flip):** "I have $150k cash + hard money. Find me a house in Detroit I can buy,
  fix and sell for at least $30k profit."
- **Wholesaler:** "Find properties in Detroit/Memphis I can put under contract and assign to a cash
  buyer for a $10k fee."

Evidence labels: **[live]** = real Perplexity research; **[fixture]** = workflow/UI test with
placeholder data; **[test]** = automated test.

## 1. What a real investor/wholesaler needs, and where AIWholesail stands

| # | Workflow step | Investor | Wholesaler | Today in AIWholesail | Verdict |
|---|---|---|---|---|---|
| 1 | Pick a market | ✓ | ✓ | Agent workspace: type a city/ZIP, saved per market, history sidebar | ✅ Works |
| 2 | Understand the market (prices, inventory, DOM) | ✓ | ✓ | Market Intelligence agent [live]: dated ZIP-level medians, DOM, sources, method caveats | ✅ Works |
| 3 | Find candidate properties | ✓ | ✓ | Flip/Wholesale agents [live]: real addresses with direct listing links (Redfin, RE/MAX, Houzeo, Movoto), dated | ✅ Works, partial coverage (web search ≠ MLS) |
| 4 | Find off-market / motivated-seller leads | ○ | ✓✓ | Legacy off-market search (PropData/BatchData) exists; **not** connected to the agent | ⚠️ Gap |
| 5 | Pull sold comps → ARV | ✓✓ | ✓✓ | Agent researches comps from the web; no structured sold-comp data; legacy comps use the scraper | ⚠️ Biggest quality gap |
| 6 | Estimate rehab | ✓✓ | ✓ | Agent researches local cost ranges; legacy photo analysis exists, not connected | ⚠️ Partial |
| 7 | Run the numbers (profit, ROI, MAO, spread) | ✓✓ | ✓✓ | Deal desk calculator v2: matches PRD §11 vectors exactly in the UI; unknown vs $0 costs; scenarios; saved per property | ✅ Works |
| 8 | Save and track the deal | ✓ | ✓ | Save lead (per market) + one-click **Add to pipeline** (lands in existing Pipeline "New lead") | ✅ Works |
| 9 | Find a buyer (dispo) | — | ✓✓ | **Match buyers** uses the user's own buyer list (existing `/api/buyers/match`) | ✅ Works if buyers exist |
| 10 | Buyer packet / deal sheet | — | ✓ | Legacy "buyer pitch PDF" exists; not linked from agent | ⚠️ Gap |
| 11 | Contract / assignment | ✓ | ✓✓ | Legacy Contracts (PDF) exists; agent correctly does not generate contracts (PRD out of scope) | ⚠️ Link only (user-initiated) |
| 12 | Owner contact / outreach | ○ | ✓✓ | Skip trace + sequences exist in legacy; sequences **never send** (no worker processes `sequence_executions`) | ❌ Existing bug, out of agent scope |
| 13 | Come back later | ✓ | ✓ | History, saved leads, numbers persist across reloads with original timestamps [test + fixture] | ✅ Works |

## 2. Journeys walked

**Journey 1 — investor, first value [fixture + live]:** sign up → 7-day Pro trial is created
automatically → `/app/agents` → "Detroit, MI" → *Find undervalued acquisitions* → 2 leads with
source chips, "not verified" list, assumptions, sources → *Save lead* → *Add to pipeline* →
*Run numbers* → used observed asking price, entered ARV/rehab/holding/selling → profit $45,000,
ROI 29.0%, ARV −10% $25,000, +10% $65,000 (PRD §11 exact). Live equivalent: 3 Detroit leads with
direct listing pages, 21 s, $0.006.

**Journey 2 — wholesaler [fixture + live]:** clicked the *Model buyer economics* follow-up → agent
switched to Wholesaling, kept Detroit and the property focus → *Match buyers* → "No buyer matches ·
add buyers". Live Detroit wholesale: 5 leads $64,900–$149,900, every link a real listing page.

**Journey 3 — market comparison [live]:** Detroit ZIP comparison named 48228/48205/48213 with
November 2026 medians and days on market, and routed follow-ups to the Flip and Wholesale agents.

**Journey 4 — returning user [fixture]:** reload → all runs, timestamps, saved lead restored.

## 3. Live research results (Perplexity Agent API, `openai/gpt-6-luna`, 2026-12-15)

| Agent | Market | Result | Time | Cost | Sources | Leads |
|---|---|---|---:|---:|---:|---:|
| Flip | Detroit | completed | 21 s | $0.0060 | 30 | 3 |
| Wholesale | Detroit | completed | 21 s | $0.0063 | 30 | 5 |
| Market | Detroit | completed | 23 s | $0.0057 | 27 | 0 (market) |
| Flip (comps) | Memphis | completed | 26 s | $0.0077 | 30 | 1 |
| Wholesale (buyer prices) | Memphis | completed | 23 s | $0.0049 | 29 | 4* |
| Market | Memphis | completed | 20 s | $0.0057 | 30 | 0 (market) |
| Flip | Detroit (2nd run) | **provider incomplete** | — | charged | — | — |

- Completion 6/7 (86%) sequential. PRD beta target is ≥90%.
- 5 of 6 **parallel** calls returned HTTP 429 → provider rate limit. Fixed: per-server cap now 2 (configurable).
- p95 latency ≈ 26 s (target ≤ 45 s). Cost ≈ **$0.006 per research turn**.
- *Memphis wholesale "leads" were recorded investor **purchases** (closed sales), wrongly labelled as
  asking prices. Fixed: the model must now classify each price as asking / sold / other / unknown.

## 4. Fixed in this PR during the evaluation

1. Closed sales mislabelled as asking prices (above).
2. Provider 429 bursts → configurable in-flight cap (default 2).
3. Server never answered when a quota was hit (`req.destroyed` is true once Node reads the body).
4. Cancel did not record as cancelled.
5. Same-request cache missed because context changed after each run.
6. Trial users saw "Pro plan" → `/config` now returns `is_trial`, daily limit and credits left.
7. Cmd-K launcher button covered the composer send button → hidden on the workspace.
8. DELETE returned 204, which the shared API client reports as a network error → JSON 200.
9. "Saved" state was matched per run, not per address (fix lands with the design merge).

## 5. Recommended next improvements (ranked by impact on activation and paid conversion)

1. **Trial allowance is too small to finish one journey.** 3 research credits/day (now 10, owner decision 2026-12-15) ran out in the
   middle of Journey 1+2. At ~$0.006/run, 10/day for trials costs ≤ $0.06/user/day. *Owner decision.*
2. **One agent, not two.** The old Cmd-K agent (Claude + Zillow scraper) still pops "Meet your AI
   Agent" on every app page. Point Cmd-K at `/app/agents` or retire it. *Owner decision.*
3. **Structured sold comps for ARV** (PRD P1, likely a launch blocker): web-search comps are thin
   (Memphis flip comps returned 1 property). A licensed comps/AVM adapter behind the same provider
   interface would make ARV defensible.
4. **Dispo kit for wholesalers:** link "Buyer packet PDF" (exists) and "Start contract" (exists,
   user-initiated, prefilled address) from a saved lead.
5. **Off-market sources in the agent** (public-record lists via existing PropData/BatchData
   integrations), keeping the PRD rule: no inferred owner distress, no contact harvesting.
6. **Retry policy for provider `incomplete`** (1 in 7): one budgeted retry with a narrower prompt,
   counted against quota. *Owner decision (cost).*
7. Fix the existing sequences worker (outreach never sends) — separate PR, outside agent scope.
8. Map of verified lead locations and saved-criteria monitoring (PRD P1).

## 6. Not yet verified

- Billing flows (BILL-01/02) in Stripe test mode, staging deploy, production rollout — need owner
  approval and staging access.
- Mobile 360 px pass on the final Apple-style design (in progress).
- SEO regression beyond `npm run test:seo` (passes).
