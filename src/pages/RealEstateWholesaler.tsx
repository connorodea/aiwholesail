import React, { useState, useEffect, useRef } from 'react';
import { analytics } from '@/lib/analytics';
import { PropertySearch } from '@/components/PropertySearch';
import { PropertyCard } from '@/components/PropertyCard';
import { PropertyModal } from '@/components/PropertyModal';

import { Property, PropertySearchParams } from '@/types/zillow';
import { zillowAPI } from '@/lib/zillow-api';
import { sortPropertiesByWholesalePotential } from '@/lib/wholesale-calculator';
import { applyPreEnrichmentToggles } from '@/lib/property-filters';
import { filterByMaxDaysOnMarket } from '@/lib/property-filter';
import { scoreAllProperties, filterMotivatedSellers, MIN_MOTIVATED_SCORE } from '@/lib/motivated-seller-score';
import { isCountyWithoutState, isStateOnlyLocation } from '@/lib/locationValidation.js';
import { useSearchHistory } from '@/hooks/useSearchHistory';
import { buildOnMarketHistoryLabel } from '@/lib/searchHistoryLabels.js';
import {
  RECENT_SEARCHES_CHIPS_FLAG,
  isRecentSearchesChipsEnabled,
} from '@/lib/searchHistoryFlag.js';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { User, Download, Bell, GitCompareArrows, Check, LayoutGrid, Map as MapIcon, Sparkles, ArrowRight } from 'lucide-react';
import { lazy, Suspense } from 'react';
import { property as propertyApi, tokenStorage } from '@/lib/api-client';
import { useAuth } from '@/contexts/AuthContext';
import { useFavorites } from '@/hooks/useFavorites';
import { useLeads } from '@/hooks/useLeads';
import { useSubscription } from '@/hooks/useSubscription';
import { toast } from 'sonner';
import { PropertyAlertsManager } from '@/components/PropertyAlertsManager';
import { PopularMarketsEmptyState } from '@/components/PopularMarketsEmptyState';
import { AIWholesaleAnalyzer } from '@/components/AIWholesaleAnalyzer';
import { PropDataMarketPanel } from '@/components/PropDataMarketPanel';
import { PropDataPropertySearch } from '@/components/PropDataPropertySearch';
import { DashboardNav } from '@/components/DashboardNav';
import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { ArrowUpDown, Eye, EyeOff } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { AbsenteeOwnerSearch } from '@/components/AbsenteeOwnerSearch';
import { ErrorBoundary } from '@/components/ErrorBoundary';
import { Building2, Home, FlaskConical } from 'lucide-react';
import { useFeatureFlag } from '@/hooks/useFeatureFlag';
import { PropertyComparison } from '@/components/PropertyComparison';
import { AITopPicksSection } from '@/components/AITopPicksSection';
import { SaveSearchAsAlertDialog } from '@/components/SaveSearchAsAlertDialog';
import { AlertOnboardingBanner } from '@/components/AlertOnboardingBanner';
import { TrialCountdownBanner } from '@/components/TrialCountdownBanner';
import { SearchLoadingState } from '@/components/SearchLoadingState';
// PropertyMap is heavy (Leaflet + react-leaflet + leaflet.heat ≈ 80KB
// gzipped). Lazy-load so the markers view only pays the bundle cost
// when the user explicitly switches to it.
const PropertyMapLazy = lazy(() =>
  import('@/components/PropertyMap').then((m) => ({ default: m.PropertyMap }))
);
import { RealtimeProgressBar } from '@/components/RealtimeProgressBar';
import { Switch } from '@/components/ui/switch';
import { Label } from '@/components/ui/label';

export default function RealEstateWholesaler() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const { favorites } = useFavorites();
  const { exportAllLeads, loading: exportLoading } = useLeads();
  const { tier, isElite, isSubscribed } = useSubscription();
  const [properties, setProperties] = useState<Property[]>([]);
  const [selectedProperty, setSelectedProperty] = useState<Property | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [loadingStatus, setLoadingStatus] = useState<string>('');
  const [loadingProgress, setLoadingProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [showFavorites, setShowFavorites] = useState(false);
  const [showAlerts, setShowAlerts] = useState(false);
  const [lastSearchLocation, setLastSearchLocation] = useState<string>('');
  // "Listed within" filter from the search form, captured AT search time so
  // re-renders + tab switches don't accidentally re-filter against the live
  // form (which the user may have changed but not yet re-submitted).
  const [activeMaxDaysOnMarket, setActiveMaxDaysOnMarket] = useState<string | undefined>(undefined);
  const [sortBy, setSortBy] = useState<'price-high' | 'price-low' | 'newest' | 'oldest' | 'default'>('default');
  const [isSearchingFSBO, setIsSearchingFSBO] = useState<boolean>(false);
  // Unified on/off-market search is gated behind a feature flag while we
  // dogfood. Until enabled for the user, the toggle UI hides and the page
  // forces on-market mode regardless of the ?mode= URL param — old
  // bookmarks to /app?mode=off-market degrade silently to the legacy view
  // instead of breaking.
  const { enabled: unifiedSearchEnabled } = useFeatureFlag('unified-search');
  // On-market heatmap toggle. Same flag PropertyMap reads internally —
  // we re-check here to gate the toggle UI (Cards vs Map) so users
  // without the flag never see the toggle (and the heavy PropertyMap
  // chunk is never lazy-loaded).
  const { enabled: onMarketHeatmapEnabled } = useFeatureFlag('on-market-heatmap');
  const [resultsView, setResultsView] = useState<'cards' | 'map'>('cards');

  // Recent-searches history — lifted from PropertySearch so the container
  // (which knows when results land) can populate `resultCount` after a
  // search completes. Chip click flows back through `handleSearch` via
  // `onSearch(params)`, which re-records and dedupes by hash.
  const recentChipsFlag = useFeatureFlag(RECENT_SEARCHES_CHIPS_FLAG);
  const recentChipsEnabled = isRecentSearchesChipsEnabled(recentChipsFlag);
  const {
    history: searchHistory,
    recordSearch: recordSearchHistory,
    recordResultCount,
    removeSearch: removeSearchFromHistory,
    clear: clearSearchHistory,
  } = useSearchHistory<PropertySearchParams>({
    mode: 'on-market',
    buildLabel: buildOnMarketHistoryLabel,
  });

  const [searchParams, setSearchParams] = useSearchParams();
  const urlMode = searchParams.get('mode') === 'off-market' ? 'off-market' : 'on-market';
  const [searchMode, setSearchModeState] = useState<'on-market' | 'off-market'>(urlMode);
  const setSearchMode = (mode: 'on-market' | 'off-market') => {
    setSearchModeState(mode);
    const next = new URLSearchParams(searchParams);
    if (mode === 'off-market') next.set('mode', 'off-market');
    else next.delete('mode');
    setSearchParams(next, { replace: true });
  };
  // Effective mode is what the render path actually reads. When the flag
  // is off, force on-market — independent of stored state or URL.
  const effectiveSearchMode = unifiedSearchEnabled ? searchMode : 'on-market';
  const [compareMode, setCompareMode] = useState(false);
  const [compareSelected, setCompareSelected] = useState<Property[]>([]);
  const [showComparison, setShowComparison] = useState(false);
  const [saveAlertOpen, setSaveAlertOpen] = useState(false);
  // Default: show ALL properties so users know the search is working while
  // zestimates are still being calculated. Toggle ON to hide non-deals.
  const [hideNegativeSpreads, setHideNegativeSpreads] = useState(false);
  const [agentPromptInput, setAgentPromptInput] = useState('');
  const searchIdRef = useRef(0);
  const resultsRef = useRef<HTMLDivElement>(null);
  const propertyCardsRef = useRef<HTMLDivElement>(null);
  // Tracks whether we've already done the "first-cards-landed" scroll for the
  // current search. Reset on each new submit so a fresh search re-scrolls.
  const firstResultsShownRef = useRef(false);

  // Email deep-link handler. The spread-alert worker emits links of the form
  // `/app?zpid=<id>&utm_source=alert-email`; this effect resolves the zpid
  // against the property_search_cache row written when the email was sent
  // and auto-opens the property modal. Runs once on mount.
  useEffect(() => {
    const zpidParam = searchParams.get('zpid');
    if (!zpidParam) return;
    let cancelled = false;
    (async () => {
      try {
        const res = await propertyApi.getByZpid(zpidParam);
        if (cancelled || !res?.data?.property) return;
        setSelectedProperty(res.data.property);
        analytics.emailDeeplinkOpened(
          zpidParam,
          searchParams.get('utm_source') || undefined
        );
        // Clean the URL so a refresh doesn't re-trigger and so the modal can
        // be closed without leaving stale params behind.
        const next = new URLSearchParams(searchParams);
        next.delete('zpid');
        next.delete('utm_source');
        next.delete('utm_medium');
        next.delete('utm_campaign');
        setSearchParams(next, { replace: true });
      } catch (err) {
        console.error('[deeplink] zpid lookup failed:', zpidParam, err);
        toast.error('Could not load that property — it may have expired from your alerts.');
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // A property is a confirmed non-deal when it has both a price and a
  // zestimate, and the price is at or above the zestimate. Properties still
  // awaiting a zestimate are NOT classified as negative — they're shown so
  // the grid populates immediately during enrichment.
  const isNegativeSpread = (p: Property) =>
    !!p.price && !!p.zestimate && p.price >= p.zestimate;

  const handleSearch = async (params: PropertySearchParams) => {
    // Track search event
    analytics.propertySearch(params.location, { propertyType: params.homeType, minPrice: params.price_min, maxPrice: params.price_max });

    // Validate county searches have a state
    if (isCountyWithoutState(params.location)) {
      setError("Please include a state with county searches. Example: 'Oakland County, MI' or 'Oakland County, Michigan'");
      toast.error("Please add a state to your county search (e.g., 'Oakland County, MI')");
      return;
    }

    // Record into recent-searches history AFTER the county-check passes —
    // so rejected county-without-state entries never land in the chip row.
    // `recordSearchHistory` returns the entry id; we patch its
    // `resultCount` once enrichment settles.
    const historyId = recordSearchHistory(params);

    // Increment search ID to prevent stale enrichment overwrites
    searchIdRef.current += 1;
    const currentSearchId = searchIdRef.current;

    try {
      setIsLoading(true);
      setLoadingStatus(`Searching for properties in ${params.location}...`);
      setLoadingProgress(20);
      setProperties([]);
      setError(null);
      setLastSearchLocation(params.location);
      setActiveMaxDaysOnMarket(params.maxDaysOnMarket);
      setIsSearchingFSBO(params.fsboOnly || false);

      // Reset the second-scroll tracker so this search can re-trigger.
      firstResultsShownRef.current = false;

      // Smoothly scroll to results region as soon as the search fires.
      // Gives instant feedback that something is happening + carries the
      // user's eye down to where the loader + results will render.
      requestAnimationFrame(() => {
        resultsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      });

      // Step 1: Resolve the location text into the list of effective queries.
      // Three cases (only when MULTI_LOCATION_SEARCH_ENABLED is true; otherwise
      // the rollback flag forces the original single-query path):
      //  - multiple ZIPs in the text       → fan out, one search per ZIP
      //  - single ZIP/address + radius set → expand to nearby ZIPs, fan out
      //  - single location, no radius      → original single-query path
      const { isMultiLocationSearchEnabled } = await import('@/lib/feature-flags');
      const multiLocationEnabled = isMultiLocationSearchEnabled(user?.email);
      const { parseZipList, resolveOrigin, zipsWithinRadius, fanOutZipSearch, MAX_ZIPS_PER_SEARCH } = await import('@/lib/zip-search');
      const parsed = multiLocationEnabled ? parseZipList(params.location) : { valid: [], invalid: [] };
      let effectiveLocations: string[] = [params.location];

      if (parsed.valid.length >= 2) {
        effectiveLocations = parsed.valid.slice(0, MAX_ZIPS_PER_SEARCH);
        if (parsed.valid.length > MAX_ZIPS_PER_SEARCH) {
          toast.info(`Capped at ${MAX_ZIPS_PER_SEARCH} ZIPs — using the first ${MAX_ZIPS_PER_SEARCH}.`);
        }
        setLoadingStatus(`Searching ${effectiveLocations.length} ZIPs in parallel…`);
      } else if (multiLocationEnabled && params.radiusMi && params.radiusMi > 0) {
        const origin = await resolveOrigin(params.location);
        if (!origin) {
          toast.warning(`Couldn't resolve "${params.location}" to coordinates — falling back to single-location search.`);
        } else {
          const nearby = await zipsWithinRadius({ lat: origin.lat, lng: origin.lng }, params.radiusMi, MAX_ZIPS_PER_SEARCH);
          if (nearby.length === 0) {
            toast.warning(`No US ZIPs found within ${params.radiusMi} mi — searching the single location instead.`);
          } else {
            effectiveLocations = nearby.map((n) => n.zip);
            setLoadingStatus(`Searching ${effectiveLocations.length} ZIPs within ${params.radiusMi} mi of ${origin.label}…`);
          }
        }
      }

      // Fetch every page Zillow has for this query. We pass a high ceiling
      // (100 pages ≈ 4,000+ properties) so the search isn't artificially
      // truncated — Zillow's own totalPages stops the loop at the real end.
      // For multi-location fan-out we cap pages per ZIP to keep total API calls bounded.
      const isStateSearch = isStateOnlyLocation(params.location);
      const isFanout = effectiveLocations.length > 1;
      const maxPages = isFanout ? 5 : 100;

      if (isStateSearch && !isFanout) {
        setLoadingStatus(`State-wide search: fetching every listing across ${params.location}... This may take a minute or two.`);
      }

      let searchResults: Property[];
      if (isFanout) {
        // Bounded-concurrency fan-out, dedupe by zpid.
        const fanProgress = { done: 0 };
        const batches = await fanOutZipSearch(
          effectiveLocations,
          async (loc) => {
            const r = await zillowAPI.searchProperties({ ...params, location: loc, radiusMi: undefined }, maxPages);
            fanProgress.done += 1;
            const pct = Math.round((fanProgress.done / effectiveLocations.length) * 60) + 20;
            setLoadingProgress(pct);
            setLoadingStatus(`Searched ${fanProgress.done}/${effectiveLocations.length} ZIPs — ${(r as Property[]).length} listings found this ZIP`);
            return r;
          },
          3, // concurrency
        );
        const seen = new Set<string>();
        searchResults = [];
        for (const { result } of batches) {
          for (const p of result as Property[]) {
            const key = p.zpid || p.id || `${p.address}-${p.price}`;
            if (seen.has(key)) continue;
            seen.add(key);
            searchResults.push(p);
          }
        }
      } else {
        searchResults = await zillowAPI.searchProperties(params, maxPages, (loaded, total, count) => {
          const pct = Math.round((loaded / total) * 60) + 20; // 20-80% range for search
          setLoadingProgress(pct);
          setLoadingStatus(`Fetching page ${loaded}/${total} — ${count} properties found so far...`);
        });
      }

      if (searchResults.length === 0) {
        setError("No properties found. Try adjusting your search criteria.");
        recordResultCount(historyId, 0);
        return;
      }

      // Step 2: Filter out properties with no price (can't calculate spreads)
      let results = searchResults.filter(p => p.price && p.price > 0);

      // Apply keyword filter if provided
      if (params.keywords?.trim()) {
        const keywords = params.keywords.toLowerCase().split(',').map(k => k.trim());
        results = results.filter(p => {
          const desc = (p.description || '').toLowerCase();
          return keywords.some(kw => desc.includes(kw));
        });
      }

      // Apply on-market toggle filters (Hide Auction, Hide Foreclosure,
      // FSBO Only). Each of these used to update state but never narrow the
      // result set — the toggle was a no-op. Centralised in property-filters.
      const beforeToggles = results.length;
      results = applyPreEnrichmentToggles(results, params);
      const afterToggles = results.length;
      if (afterToggles < beforeToggles) {
        console.log(`[Search] Toggle filters: ${beforeToggles} → ${afterToggles}`, {
          auctionOnly: params.auctionOnly,
          hideForeclosures: params.hideForeclosures,
          fsboOnly: params.fsboOnly,
        });
      }

      if (results.length === 0) {
        if (params.fsboOnly) {
          setError('No FSBO properties found. Try a different location or turn off the FSBO toggle.');
        } else if (params.auctionOnly || params.hideForeclosures) {
          setError('No properties match the active filters. Try turning some off.');
        } else {
          setError('No properties found. Try adjusting your search criteria.');
        }
        recordResultCount(historyId, 0);
        return;
      }

      const sorted = sortPropertiesByWholesalePotential(results);
      setProperties(sorted);
      setLoadingProgress(80);
      setLoadingStatus(`Found ${sorted.length} properties. Now calculating spreads...`);
      setIsLoading(false); // Hide the blocking loader, show results while enriching

      // Second smooth-scroll — carries the user past the loader and lands on
      // the property grid the moment cards mount. Use a double-rAF so we wait
      // for React to commit the new render before measuring/scrolling.
      if (!firstResultsShownRef.current && sorted.length > 0) {
        firstResultsShownRef.current = true;
        requestAnimationFrame(() => {
          requestAnimationFrame(() => {
            propertyCardsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
          });
        });
      }

      // Step 3: Enrich with zestimates to calculate spreads
      try {
        console.log('[AIWholesail] Starting zestimate enrichment for', results.length, 'properties');

        const enriched = await zillowAPI.enrichWithZestimates(
          results,
          (completed, total) => {
            const pct = Math.round((completed / total) * 20) + 80; // 80-100% range
            setLoadingProgress(pct);
            setLoadingStatus(`Calculating spreads: ${completed}/${total} Zestimates checked...`);
          },
          // Progressive: re-sort after each chunk so $30K+ deals bubble to top immediately
          (partiallyEnriched) => {
            if (currentSearchId !== searchIdRef.current) return;
            const sorted = sortPropertiesByWholesalePotential(partiallyEnriched);
            setProperties(sorted);
            // Cross-tab cache write — partial data is better than none if the
            // user navigates to /app/analyzer mid-enrichment
            try {
              localStorage.setItem('aiw_search_results', JSON.stringify(sorted));
              localStorage.setItem('aiw_search_location', params.location);
              localStorage.setItem('aiw_search_timestamp', String(Date.now()));
            } catch {
              // Quota exceeded or storage disabled — non-fatal; the UI tab still has the data
            }
            // Log deals found so far
            const dealsFound = sorted.filter(p => p.zestimate && p.price && (p.zestimate - p.price) >= 30000).length;
            if (dealsFound > 0) {
              toast.success(`${dealsFound} deal${dealsFound > 1 ? 's' : ''} with +$30K spread found so far!`);
            }
          }
        );

        if (currentSearchId !== searchIdRef.current) {
          console.log('[AIWholesail] Discarding stale enrichment results');
          return;
        }

        let enrichedSorted = sortPropertiesByWholesalePotential(enriched);

        // Motivated-seller pipeline (Elite-only). When the toggle is on:
        //  1) score every property,
        //  2) filter to score >= MIN_MOTIVATED_SCORE,
        //  3) re-sort by motivation score descending (best leads first).
        // When OFF: still attach motivation scores so PropertyCard can
        // show subtle badges on any incidental high-motivation listings.
        if (params.motivatedSellersOnly) {
          enrichedSorted = filterMotivatedSellers(enrichedSorted, MIN_MOTIVATED_SCORE);
          const surfaced = enrichedSorted.length;
          if (surfaced > 0) {
            toast.success(`${surfaced} motivated seller${surfaced > 1 ? 's' : ''} surfaced in ${params.location}`);
          } else {
            toast.info('No motivated sellers in this market right now. Try broadening the location or running without the toggle.');
          }
        } else {
          enrichedSorted = scoreAllProperties(enrichedSorted);
        }

        // If the user searched with "wholesale only", auto-flip the
        // hide-negative-spreads toggle ON post-enrichment so deals are
        // surfaced. Otherwise leave it OFF (the default) so all results
        // remain visible.
        setHideNegativeSpreads(!!params.wholesaleOnly);

        setProperties(enrichedSorted);

        // Patch the recent-searches chip with the final visible result
        // count so the user can see, at a glance, which past search
        // returned how much.
        recordResultCount(historyId, enrichedSorted.length);

        // Cache results for the AI Analyzer tab. Use localStorage so the
        // cache survives tab switches, and write to sessionStorage too so
        // any older code paths still find data.
        try {
          const json = JSON.stringify(enrichedSorted);
          localStorage.setItem('aiw_search_results', json);
          localStorage.setItem('aiw_search_location', params.location);
          localStorage.setItem('aiw_search_timestamp', String(Date.now()));
          sessionStorage.setItem('aiw_search_results', json);
          sessionStorage.setItem('aiw_search_location', params.location);
        } catch {
          // Quota exceeded — keep going, in-memory state still works for this tab
        }

        const bigDeals = enrichedSorted.filter(p => p.price && p.zestimate && (p.zestimate - p.price) >= 30000).length;
        const allPositive = enrichedSorted.filter(p => p.price && p.zestimate && p.zestimate > p.price).length;
        const withZest = enrichedSorted.filter(p => p.zestimate).length;

        // Clear progress bar
        setLoadingProgress(0);
        setLoadingStatus('');

        if (bigDeals > 0) {
          toast.success(`Found ${bigDeals} properties with +$30K spreads! (${allPositive} total below market, ${withZest} Zestimates checked)`);
        } else if (allPositive > 0) {
          toast.info(`${allPositive} properties below market value, but none with +$30K spreads yet. Try a different area.`);
        } else {
          toast.info(`No deals found in this area — all ${withZest} properties are at or above Zestimate. Try a different location.`);
        }
      } catch (enrichError) {
        console.warn('Enrichment failed:', enrichError);
        setLoadingProgress(0);
        setLoadingStatus('');
        toast.error('Zestimate enrichment failed. Showing results without spread data.');
      }

    } catch (error) {
      console.error('Search failed:', error);
      const errorMessage = error instanceof Error ? error.message : "An error occurred while searching";

      // Check for subscription-related errors
      const isNotAuth = errorMessage === 'NOT_AUTHENTICATED' || errorMessage.includes('NOT_AUTHENTICATED');

      if (errorMessage.includes('search limit') || errorMessage.includes('SEARCH_LIMIT_REACHED')) {
        toast.error('Daily search limit reached. Upgrade to Elite for unlimited searches.', {
          action: {
            label: 'Upgrade',
            onClick: () => navigate('/pricing'),
          },
        });
      } else if (errorMessage.includes('SUBSCRIPTION_REQUIRED') || errorMessage.includes('Subscription required')) {
        toast.error('A subscription is required to search properties. Start your free trial today.', {
          action: {
            label: 'View Plans',
            onClick: () => navigate('/pricing'),
          },
        });
      } else if (isNotAuth) {
        // Thrown by ZillowAPI when the access token is missing/expired.
        // Surface a sign-in CTA instead of the opaque "401" toast that
        // cpodea5 hit on 2026-05-13.
        //
        // Emit a PostHog event BEFORE showing the toast so the observability
        // pipeline (docs/observability/SLO_SPEC.md P1.1) sees every occurrence.
        // The combination `has_stored_user=true` AND `has_access_token=false`
        // is the precise zombie-session signature the alert rule filters on.
        analytics.capture('not_authenticated_toast_shown', {
          route: typeof window !== 'undefined' ? window.location.pathname : '',
          has_stored_user: tokenStorage.getUser() !== null,
          has_access_token: tokenStorage.getAccessToken() !== null,
          posthog_session_id:
            typeof window !== 'undefined' &&
            window.posthog &&
            typeof window.posthog.get_session_id === 'function'
              ? window.posthog.get_session_id()
              : undefined,
          user_id: user?.id,
        });
        toast.error('Your session has expired. Please sign in to search.', {
          action: {
            label: 'Sign in',
            onClick: () => navigate('/auth?mode=signin'),
          },
        });
      } else {
        toast.error(errorMessage);
      }

      // Suppress the inline <section> error box for NOT_AUTHENTICATED — the
      // toast above already explains it with a recovery action. Rendering the
      // raw "NOT_AUTHENTICATED" string in the red box made it look like a P1
      // production incident to cpodea5 on 2026-05-14. All other error classes
      // keep their inline render (search-limit, subscription-required, etc.).
      if (!isNotAuth) {
        setError(errorMessage);
      }
    } finally {
      setIsLoading(false);
      setLoadingProgress(0);
      setLoadingStatus('');
    }
  };

  return (
    <div className="min-h-screen bg-[#08090a] text-white font-sans">
      <DashboardNav />

      {/* Main Content */}
      <main className="container mx-auto mobile-padding pt-20 sm:pt-24 pb-12 sm:pb-16 space-y-12 sm:space-y-16 lg:space-y-20">
        {showAlerts ? (
          <section className="animate-fade-in">
            <PropertyAlertsManager />
          </section>
        ) : !showFavorites ? (
          <>
            {/* Hero Search Section */}
            <section className="text-center space-y-6 sm:space-y-10 max-w-6xl mx-auto animate-fade-in">
              <div className="space-y-3 sm:space-y-6">
                <h1 className="text-3xl md:text-4xl font-medium tracking-tight">
                  Find profitable real estate deals
                </h1>
                <p className="text-lg text-muted-foreground font-light max-w-2xl mx-auto leading-relaxed">
                  {effectiveSearchMode === 'on-market'
                    ? 'Discover undervalued listings with AI-powered analysis and comprehensive market data'
                    : 'Search off-market properties — absentee owners, pre-foreclosure, tax delinquent, high equity, and more'}
                </p>
              </div>

              {/* Conversational AI Agent OS Launch Bar — lets investors talk directly
                  to the multi-agent system or open the full-screen /app/agent workspace */}
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  const q = agentPromptInput.trim();
                  navigate(q ? `/app/agent?q=${encodeURIComponent(q)}` : '/app/agent');
                }}
                className="max-w-3xl mx-auto rounded-2xl border border-cyan-500/30 bg-neutral-950/90 p-2 pl-4 flex flex-col sm:flex-row items-stretch sm:items-center gap-2 shadow-lg shadow-black/40"
              >
                <div className="flex items-center gap-2.5 flex-1 min-w-0">
                  <Sparkles className="h-4 w-4 text-cyan-400 shrink-0" />
                  <input
                    type="text"
                    value={agentPromptInput}
                    onChange={(e) => setAgentPromptInput(e.target.value)}
                    placeholder="Ask your AI Deal Agent — e.g. 'Find top 5 spreads in 85032 & underwrite the #1 deal'…"
                    className="w-full bg-transparent border-0 outline-none text-sm text-white placeholder:text-neutral-500 py-1.5"
                  />
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="submit"
                    className="flex-1 sm:flex-initial inline-flex items-center justify-center gap-1.5 px-4 py-2 rounded-xl text-xs font-semibold bg-cyan-500 hover:bg-cyan-400 text-neutral-950 transition-colors"
                  >
                    <span>{agentPromptInput.trim() ? 'Run Agent' : 'Open AI Agent OS'}</span>
                    <ArrowRight className="h-3.5 w-3.5" />
                  </button>
                </div>
              </form>

              {/* On-market / Off-market toggle. Persists to ?mode= URL param.
                  Hidden until the `unified-search` flag is enabled for the user. */}
              {unifiedSearchEnabled && (
                <div className="flex justify-center">
                  <div
                    role="tablist"
                    aria-label="Search mode"
                    className="inline-flex rounded-xl border border-neutral-800 bg-neutral-900/60 p-1"
                  >
                    <button
                      role="tab"
                      aria-selected={effectiveSearchMode === 'on-market'}
                      onClick={() => setSearchMode('on-market')}
                      className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                        effectiveSearchMode === 'on-market'
                          ? 'bg-neutral-100 text-neutral-950 shadow-sm'
                          : 'text-neutral-400 hover:text-neutral-100'
                      }`}
                    >
                      <Home className="h-3.5 w-3.5" />
                      On-market
                    </button>
                    <button
                      role="tab"
                      aria-selected={effectiveSearchMode === 'off-market'}
                      onClick={() => setSearchMode('off-market')}
                      className={`inline-flex items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                        effectiveSearchMode === 'off-market'
                          ? 'bg-amber-400 text-neutral-950 shadow-sm'
                          : 'text-neutral-400 hover:text-neutral-100'
                      }`}
                    >
                      <Building2 className="h-3.5 w-3.5" />
                      Off-market
                    </button>
                  </div>
                </div>
              )}

              {/* Mode-specific search UI. On-market = existing Zillow flow.
                  Off-market = PropData absentee owner search (PR #170). */}
              {effectiveSearchMode === 'on-market' ? (
                <div className="feature-card p-8 backdrop-blur-sm">
                  <PropertySearch
                    onSearch={handleSearch}
                    isLoading={isLoading}
                    searchHistory={searchHistory}
                    recentChipsEnabled={recentChipsEnabled}
                    onRemoveHistory={removeSearchFromHistory}
                    onClearHistory={clearSearchHistory}
                  />
                </div>
              ) : (
                <div className="text-left">
                  <div
                    role="status"
                    className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-amber-400/30 bg-amber-400/10 px-4 py-2.5 text-sm"
                  >
                    <span className="inline-flex items-center gap-1.5 rounded-full bg-amber-400 px-2 py-0.5 text-xs font-semibold text-neutral-950">
                      <FlaskConical className="h-3 w-3" aria-hidden="true" />
                      Beta
                    </span>
                    <span className="text-neutral-200">
                      Off-market search is in active development — coverage and result quality vary by region.
                    </span>
                    <a
                      href="mailto:connor@upscaledinc.com?subject=Off-market%20feedback"
                      className="text-amber-300 underline-offset-2 hover:underline"
                    >
                      Send feedback
                    </a>
                  </div>
                  <ErrorBoundary label="AbsenteeOwnerSearch">
                    <AbsenteeOwnerSearch />
                  </ErrorBoundary>
                </div>
              )}

              {/* Trial countdown banner — only renders for trial users with ≤3 days remaining */}
              <div className="text-left">
                <TrialCountdownBanner />
              </div>

              {/* Onboarding nudge — only renders if user has 0 alerts */}
              <div className="text-left">
                <AlertOnboardingBanner suggestedLocation={lastSearchLocation} />
              </div>
            </section>

            {/* On-market results pipeline: search loading state, empty state,
                results grid, error UI. Hidden in off-market mode — the
                AbsenteeOwnerSearch component above owns its own results UI. */}
            {effectiveSearchMode === 'on-market' && (
            <>
            {/* Anchor for smooth-scroll after Search Properties is clicked.
                scroll-mt-* gives the smooth scroll some breathing room from the sticky header. */}
            <div ref={resultsRef} className="scroll-mt-20 sm:scroll-mt-24" aria-hidden="true" />

            {/* Loading Animation — visible during search AND enrichment */}
            {(isLoading || loadingProgress > 0) && (
              <SearchLoadingState progress={loadingProgress} status={loadingStatus} />
            )}

            {/* First-run empty state — collapses the "what should I search?" decision into one click.
                Only renders when nothing has been searched yet (not loading, no error, no results, no
                cached search). This is the fix for the 77% activation leak surfaced in the trial-results analysis. */}
            {!isLoading && loadingProgress === 0 && !error && properties.length === 0 && !lastSearchLocation && (
              <PopularMarketsEmptyState onSelect={handleSearch} />
            )}

            {/* Anchor for the second smooth-scroll — lands on the property grid
                once cards first mount. scroll-mt-* keeps clear of the sticky header. */}
            <div ref={propertyCardsRef} className="scroll-mt-20 sm:scroll-mt-24" aria-hidden="true" />

            {/* Results Section */}
            {!isLoading && properties.length > 0 && (() => {
              const afterSpreadFilter = hideNegativeSpreads
                ? properties.filter(p => !isNegativeSpread(p))
                : properties;
              const visibleProperties = filterByMaxDaysOnMarket(afterSpreadFilter, activeMaxDaysOnMarket);
              const hiddenNegativeCount = properties.length - afterSpreadFilter.length;
              const hiddenStaleCount = afterSpreadFilter.length - visibleProperties.length;
              const stillEnriching = loadingProgress > 0 && loadingProgress < 100;
              return (
              <section className="space-y-6 sm:space-y-10 animate-fade-in">
                {/* Progressive-enrichment callout — visible while zestimates are still
                    landing. Explains the "spreads will pop to top automatically" behavior
                    so users don't think the results are static. The real-time progress
                    bar on the right is synced 1:1 with the actual search/enrichment pipeline. */}
                {stillEnriching && (
                  <div className="flex items-start gap-4 rounded-xl border border-cyan-500/30 bg-cyan-500/[0.06] px-4 py-3">
                    <div className="relative shrink-0 mt-1.5">
                      <span className="absolute inset-0 rounded-full bg-cyan-400/40 animate-ping" />
                      <span className="relative block h-2.5 w-2.5 rounded-full bg-cyan-400" />
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-medium text-cyan-100">
                        Still calculating spreads — best deals will pop to the top automatically
                      </div>
                      <div className="text-xs text-cyan-300/70 mt-0.5">
                        You can start browsing now. As more Zestimates come in, properties will re-sort so the biggest spreads land at the top.
                      </div>
                    </div>
                    <RealtimeProgressBar
                      progress={loadingProgress}
                      status={loadingStatus}
                      compact
                    />
                  </div>
                )}
                <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
                  <div className="space-y-1 sm:space-y-2">
                    <h2 className="text-xl sm:text-2xl font-medium tracking-tight">
                      {visibleProperties.some(p => p.price && p.zestimate && p.price < p.zestimate)
                        ? 'Best deals found'
                        : 'Search results'}
                    </h2>
                    <p className="text-sm sm:text-base text-neutral-400 font-light">
                      {visibleProperties.length} {visibleProperties.length === 1 ? 'property' : 'properties'} shown
                      {hideNegativeSpreads && hiddenNegativeCount > 0 && (
                        <span className="text-neutral-500"> · {hiddenNegativeCount} hidden</span>
                      )}
                      {activeMaxDaysOnMarket && hiddenStaleCount > 0 && (
                        <span className="text-neutral-500">
                          {' · '}
                          {hiddenStaleCount} older than {activeMaxDaysOnMarket}d
                        </span>
                      )}
                    </p>
                  </div>

                  {user && properties.length > 0 && (
                    <div className="flex items-center gap-2 flex-wrap -mx-4 px-4 sm:mx-0 sm:px-0 overflow-x-auto sm:overflow-visible scrollbar-none">
                      {/* Cards / Map toggle — flag-gated. Map view lazy-loads
                          the PropertyMap chunk (Leaflet + leaflet.heat).
                          When user has the on-market-heatmap flag, they can
                          flip to the heatmap inside the map view. */}
                      {onMarketHeatmapEnabled && (
                        <div className="inline-flex items-center h-9 rounded-md border border-border overflow-hidden text-sm font-medium" role="group" aria-label="Results view">
                          <button
                            type="button"
                            onClick={() => setResultsView('cards')}
                            className={`px-3 h-9 flex items-center gap-1.5 transition-colors ${
                              resultsView === 'cards'
                                ? 'bg-cyan-500/10 text-cyan-400'
                                : 'bg-transparent text-neutral-400 hover:text-neutral-200'
                            }`}
                          >
                            <LayoutGrid className="h-4 w-4" /> Cards
                          </button>
                          <button
                            type="button"
                            onClick={() => setResultsView('map')}
                            className={`px-3 h-9 flex items-center gap-1.5 border-l border-border transition-colors ${
                              resultsView === 'map'
                                ? 'bg-cyan-500/10 text-cyan-400'
                                : 'bg-transparent text-neutral-400 hover:text-neutral-200'
                            }`}
                          >
                            <MapIcon className="h-4 w-4" /> Map
                          </button>
                        </div>
                      )}
                      <div
                        className={`flex items-center gap-2 h-9 px-3 rounded-md border text-sm font-medium smooth-transition ${
                          hideNegativeSpreads
                            ? 'bg-cyan-500/10 border-cyan-500/30 text-cyan-400'
                            : 'bg-transparent border-border text-neutral-300'
                        }`}
                        title={hideNegativeSpreads
                          ? 'Showing only properties priced below their Zestimate (deals)'
                          : 'Hide properties priced at or above their Zestimate'}
                      >
                        {hideNegativeSpreads ? (
                          <EyeOff className="h-4 w-4" />
                        ) : (
                          <Eye className="h-4 w-4" />
                        )}
                        <Label
                          htmlFor="hide-negative-spreads"
                          className="cursor-pointer text-sm font-medium select-none"
                        >
                          {hideNegativeSpreads ? 'Hiding non-deals' : 'Hide negative spreads'}
                        </Label>
                        <Switch
                          id="hide-negative-spreads"
                          checked={hideNegativeSpreads}
                          onCheckedChange={setHideNegativeSpreads}
                          className="ml-1"
                        />
                      </div>

                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="outline"
                            size="sm"
                            className="gap-2 h-9 px-4 text-sm font-medium smooth-transition"
                          >
                            <ArrowUpDown className="h-4 w-4" />
                            Sort by
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="w-48">
                          <DropdownMenuItem onClick={() => setSortBy('default')}>
                            Best Spreads First
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setSortBy('price-low')}>
                            Price: Low to High
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setSortBy('price-high')}>
                            Price: High to Low
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setSortBy('newest')}>
                            Newest on Market
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => setSortBy('oldest')}>
                            Oldest on Market
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>
                      
                      <Button
                        onClick={() => exportAllLeads(properties, lastSearchLocation)}
                        disabled={exportLoading}
                        variant="outline"
                        size="sm"
                        className="gap-2 h-9 px-4 text-sm font-medium smooth-transition"
                      >
                        <Download className="h-4 w-4" />
                        {exportLoading ? 'Exporting...' : 'Export CSV'}
                      </Button>

                      {/* Save Search as Alert */}
                      <Button
                        onClick={() => setSaveAlertOpen(true)}
                        size="sm"
                        className="gap-2 h-9 px-4 text-sm font-semibold smooth-transition bg-cyan-500 hover:bg-cyan-400 text-black shadow-lg shadow-cyan-500/20"
                      >
                        <Bell className="h-4 w-4" />
                        Save as alert
                      </Button>

                      {/* Compare Mode Toggle */}
                      <Button
                        onClick={() => {
                          setCompareMode(!compareMode);
                          if (compareMode) {
                            setCompareSelected([]);
                          }
                        }}
                        variant={compareMode ? 'default' : 'outline'}
                        size="sm"
                        className="gap-2 h-9 px-4 text-sm font-medium smooth-transition"
                      >
                        <GitCompareArrows className="h-4 w-4" />
                        {compareMode ? 'Cancel Compare' : 'Compare'}
                      </Button>

                      {/* Compare Selected Button */}
                      {compareMode && compareSelected.length >= 2 && (
                        <Button
                          onClick={() => setShowComparison(true)}
                          size="sm"
                          className="gap-2 h-9 px-4 text-sm font-medium bg-emerald-600 hover:bg-emerald-700 smooth-transition"
                        >
                          <Check className="h-4 w-4" />
                          Compare {compareSelected.length} Selected
                        </Button>
                      )}

                    </div>
                  )}
                </div>

                <AITopPicksSection
                  properties={visibleProperties}
                  onSelectProperty={setSelectedProperty}
                />

                {/* Map view — replaces the card grid when toggled. Lazy-loaded
                    so the Leaflet bundle only pays its weight on demand. The
                    PropertyMap component itself contains the Markers ↔ Heatmap
                    sub-toggle (also flag-gated by `on-market-heatmap`). */}
                {onMarketHeatmapEnabled && resultsView === 'map' && (
                  <Suspense
                    fallback={
                      <div className="flex items-center justify-center h-[500px] rounded-2xl border border-white/[0.06] bg-white/[0.02] text-sm text-neutral-400">
                        Loading map…
                      </div>
                    }
                  >
                    <PropertyMapLazy
                      properties={visibleProperties}
                      onSelectProperty={setSelectedProperty}
                    />
                  </Suspense>
                )}

                <div className={`property-grid ${onMarketHeatmapEnabled && resultsView === 'map' ? 'hidden' : ''}`}>
                  {[...visibleProperties].sort((a, b) => {
                    switch (sortBy) {
                      case 'price-high':
                        return (b.price || 0) - (a.price || 0);
                      case 'price-low':
                        return (a.price || 0) - (b.price || 0);
                      case 'newest':
                        return (a.daysOnMarket || 0) - (b.daysOnMarket || 0);
                      case 'oldest':
                        return (b.daysOnMarket || 0) - (a.daysOnMarket || 0);
                      default:
                        // Default sort: rely on state's pre-sort from
                        // sortPropertiesByWholesalePotential (qualified deals
                        // first, then by spread descending). Re-running a
                        // different inline comparator here used to produce
                        // an undefined order whenever two properties both
                        // lacked a zestimate (the old code used -Infinity
                        // sentinels, and `-Infinity - -Infinity = NaN` is an
                        // invalid comparator return — V8's sort then produced
                        // garbled order across unrelated comparisons too,
                        // which is why high-spread properties looked "mixed
                        // in" with no-zestimate ones).
                        //
                        // The state IS already sorted; preserve it by
                        // returning 0 here. Non-default sort cases (price /
                        // newest / oldest) still apply below.
                        return 0;
                    }
                  }).map((property, index) => {
                    const isCompareSelected = compareSelected.some((p) => p.id === property.id);
                    const canCompareSelect = compareSelected.length < 4 || isCompareSelected;
                    return (
                      <div
                        key={property.id}
                        className="animate-fade-in hover-scale relative"
                        style={{ animationDelay: `${index * 50}ms` }}
                      >
                        {compareMode && (
                          <div
                            className={`absolute top-3 left-3 z-10 flex items-center justify-center w-6 h-6 rounded-md border-2 cursor-pointer transition-all ${
                              isCompareSelected
                                ? 'bg-emerald-500 border-emerald-500'
                                : canCompareSelect
                                  ? 'bg-black/60 border-neutral-500 hover:border-emerald-400'
                                  : 'bg-black/60 border-neutral-700 opacity-50 cursor-not-allowed'
                            }`}
                            onClick={(e) => {
                              e.stopPropagation();
                              if (isCompareSelected) {
                                setCompareSelected((prev) =>
                                  prev.filter((p) => p.id !== property.id)
                                );
                              } else if (canCompareSelect) {
                                setCompareSelected((prev) => [...prev, property]);
                              } else {
                                toast.error('You can compare up to 4 properties at a time');
                              }
                            }}
                          >
                            {isCompareSelected && <Check className="h-4 w-4 text-white" />}
                          </div>
                        )}
                        <PropertyCard
                          property={property}
                          onViewDetails={() => setSelectedProperty(property)}
                          highlightWholesaleDeals={true}
                          showFSBOBadge={isSearchingFSBO}
                        />
                      </div>
                    );
                  })}
                </div>
              </section>
              );
            })()}

            {/* Enhanced Error States */}
            {error && (
              <section className="max-w-lg mx-auto animate-scale-in">
                <div className="bg-destructive/5 border border-destructive/20 rounded-2xl p-8 text-center feature-card">
                  <div className="w-12 h-12 bg-destructive/10 rounded-full flex items-center justify-center mx-auto mb-4">
                    <span className="text-destructive text-lg">⚠</span>
                  </div>
                  <h3 className="font-medium mb-2">Search Error</h3>
                  <p className="text-sm text-destructive mb-6 leading-relaxed">
                    {error}
                  </p>
                  <Button 
                    variant="outline" 
                    size="sm"
                    onClick={() => setError(null)}
                    className="h-9 px-4 text-sm font-medium smooth-transition"
                  >
                    Try Again
                  </Button>
                </div>
              </section>
            )}
            </>
            )}
          </>
        ) : (
          /* Enhanced Favorites Section */
          <section className="space-y-10 animate-fade-in">
            <div className="text-center space-y-4 max-w-2xl mx-auto">
              <h1 className="text-3xl md:text-4xl font-medium tracking-tight text-white">Your favorites</h1>
              <p className="text-lg text-neutral-400 font-light leading-relaxed">
                Properties you've saved for later review
              </p>
            </div>

            {favorites.length > 0 ? (
              <div className="property-grid">
                {favorites.map((property, index) => (
                  <div 
                    key={property.id}
                    className="animate-fade-in hover-scale"
                    style={{ animationDelay: `${index * 50}ms` }}
                  >
                    <PropertyCard
                      property={property}
                      onViewDetails={() => setSelectedProperty(property)}
                      highlightWholesaleDeals={true}
                    />
                  </div>
                ))}
              </div>
            ) : (
              <div className="max-w-md mx-auto animate-scale-in">
                <div className="feature-card p-10 text-center">
                  <div className="w-16 h-16 bg-muted rounded-2xl flex items-center justify-center mx-auto mb-6">
                    <User className="h-8 w-8 text-neutral-400" />
                  </div>
                  <h3 className="text-lg font-medium mb-3 tracking-tight">No favorites yet</h3>
                  <p className="text-neutral-400 mb-8 font-light leading-relaxed">
                    Start exploring properties and save the ones you like for later review
                  </p>
                  <Button 
                    onClick={() => setShowFavorites(false)} 
                    size="sm"
                    className="h-10 px-6 text-sm font-medium smooth-transition"
                  >
                    Browse Properties
                  </Button>
                </div>
              </div>
            )}
          </section>
        )}
      </main>

      {/* Property Modals */}
      <PropertyModal
        property={selectedProperty}
        isOpen={!!selectedProperty}
        onClose={() => setSelectedProperty(null)}
      />

      {/* Property Comparison Modal */}
      <PropertyComparison
        properties={compareSelected}
        isOpen={showComparison}
        onClose={() => {
          setShowComparison(false);
          setCompareMode(false);
          setCompareSelected([]);
        }}
      />

      {/* Save Search as Alert */}
      <SaveSearchAsAlertDialog
        open={saveAlertOpen}
        onOpenChange={setSaveAlertOpen}
        defaultLocation={lastSearchLocation}
      />

    </div>
  );
}