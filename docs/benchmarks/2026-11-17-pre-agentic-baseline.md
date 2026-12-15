# AIWholesail — Pre-Agentic Baseline Benchmark & Bookmark Report

**Date:** 2026-11-17  
**Repository:** `aiwholesail`  
**Branch:** `feat/agentic-real-estate-os` (from `origin/main` @ `9d57999`)

## 1. Git Bookmarks

| Bookmark Tag / Branch | Commit SHA | Notes |
|---|---|---|
| `bookmark/pre-agentic-origin-main-20261117` | `9d57999` | Production `origin/main` baseline (PR #516 ScrapingBee primary transport + 362 pSEO articles) |
| `bookmark/pre-agentic-working-tree-20261117` | `5936f02` | Previous local checkout (`feat/branded-email-system`) preserved intact |

## 2. Quantitative Baseline Metrics

| Check | Command | Result | Duration |
|---|---|---|---|
| **API Test Suite** | `cd aiwholesail-api && npm test` | **1,102 / 1,102 pass** | `12.70s` |
| **Frontend Lib Tests** | `npm run test:lib` | **274 / 274 pass** | `0.37s` |
| **Frontend SEO Tests** | `npm run test:seo` | **70 / 70 pass** | `0.19s` |
| **Zillow Action Lint** | `npm run lint:zillow-actions` | **27 / 27 pass** | `0.18s` |
| **Production Build** | `npm run build` | **Success (`20 MB` `dist/`)** | `13.00s` |

## 3. Baseline Agent Capabilities (Pre-Conversion V1)

- **UI Surface:** Hidden `Cmd+K` modal only (`CmdKAgent.tsx`), 500-char limit, plain-text output (no Markdown, no structured deal/contract/underwriting cards, no dedicated conversational workspace).
- **Backend Agent Surface:** `claude-sonnet-4-6` router + 4 Haiku subagents (`dealHunter`, `compAnalyst`, `marketWatcher`, `sellerMotivator`) + 4 Zillow-only tools (`zillow_search`, `zillow_property`, `zillow_market`, `wholesale_deal_math`). Zero user/CRM context, zero off-market search, zero skip tracing, zero multi-strategy underwriting (Flip/BRRRR/DSCR/SubTo/Rehab), zero Pipeline CRM, zero Cash Buyer matching, zero Contract PDF generation, zero Outreach Sequences, and zero Spread Alert management.
