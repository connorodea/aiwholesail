import { useState, useEffect } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  IconMenu2,
  IconX,
  IconChevronDown,
  IconSearch,
  IconBrain,
  IconLayoutKanban,
  IconUsers,
  IconRepeat,
  IconFileText,
  IconHeart,
  IconBell,
  IconAddressBook,
  IconCreditCard,
  IconLogout,
  IconUser,
  IconClock,
  IconSun,
  IconMoon,
  IconSparkles,
} from '@tabler/icons-react';
import { AnimatePresence, motion } from 'framer-motion';
import { useAuth } from '@/contexts/AuthContext';
import { useSubscription } from '@/contexts/SubscriptionContext';
import { useFavorites } from '@/hooks/useFavorites';
import { stripe } from '@/lib/api-client';
import { toast } from 'sonner';
import { AIWholesailLogo } from '@/components/AIWholesailLogo';

const navItems = [
  { href: '/app/agent', label: 'AI Agent', icon: IconSparkles, highlight: true },
  { href: '/app', label: 'Search', icon: IconSearch },
  { href: '/app/analyzer', label: 'Analyzer', icon: IconBrain },
  { href: '/app/pipeline', label: 'Pipeline', icon: IconLayoutKanban },
  { href: '/app/buyers', label: 'Buyers', icon: IconUsers },
  { href: '/app/sequences', label: 'Sequences', icon: IconRepeat },
  { href: '/app/contracts', label: 'Contracts', icon: IconFileText },
  { href: '/app/skip-trace', label: 'Skip Trace', icon: IconAddressBook },
  { href: '/app/favorites', label: 'Favorites', icon: IconHeart },
  { href: '/app/alerts', label: 'Alerts', icon: IconBell },
];

export function DashboardNav() {
  const location = useLocation();
  const { user, signOut } = useAuth();
  const { isTrialActive, trialDaysRemaining } = useSubscription();
  const { favorites } = useFavorites();
  const [mobileOpen, setMobileOpen] = useState(false);
  const [profileOpen, setProfileOpen] = useState(false);
  const [lightMode, setLightMode] = useState(() => {
    if (typeof window === 'undefined') return false;
    return (
      localStorage.getItem('aiwholesail-theme') === 'light' ||
      document.documentElement.classList.contains('light')
    );
  });

  const toggleTheme = () => {
    const next = !lightMode;
    setLightMode(next);
    document.documentElement.classList.toggle('light', next);
    localStorage.setItem('aiwholesail-theme', next ? 'light' : 'dark');
    window.dispatchEvent(new CustomEvent('aiwholesail-theme-change', { detail: { light: next } }));
  };

  useEffect(() => {
    const saved = localStorage.getItem('aiwholesail-theme');
    const isLight =
      saved === 'light' ||
      (saved !== 'dark' && document.documentElement.classList.contains('light'));
    setLightMode(isLight);
    document.documentElement.classList.toggle('light', isLight);

    const onThemeSync = (e: Event) => {
      const custom = e as CustomEvent<{ light?: boolean }>;
      const next =
        typeof custom.detail?.light === 'boolean'
          ? custom.detail.light
          : document.documentElement.classList.contains('light');
      setLightMode(next);
    };
    window.addEventListener('aiwholesail-theme-change', onThemeSync);
    return () => window.removeEventListener('aiwholesail-theme-change', onThemeSync);
  }, []);

  const initials = user?.email?.slice(0, 2).toUpperCase() || 'U';

  const handleSignOut = async () => {
    try {
      await signOut();
      toast.success('Signed out successfully');
    } catch {
      toast.error('Failed to sign out');
    }
  };

  const handleManageSubscription = async () => {
    try {
      const response = await stripe.createPortal();
      if (response.error) throw new Error(response.error);
      window.open((response.data as any)?.url, '_blank');
    } catch {
      toast.error('Failed to open subscription portal');
    }
  };

  return (
    <nav className="fixed top-0 left-0 right-0 z-50">
      {/* Main bar */}
      <div
        className={
          lightMode
            ? 'bg-white/95 backdrop-blur-xl border-b border-neutral-200/90'
            : 'bg-neutral-950/90 backdrop-blur-xl border-b border-white/[0.06]'
        }
        style={{
          boxShadow: lightMode
            ? '0 1px 2px rgba(15,23,42,0.04), 0 4px 16px rgba(15,23,42,0.05)'
            : '0 1px 0 0 rgba(255,255,255,0.03) inset, 0 4px 20px rgba(0,0,0,0.4)',
        }}
      >
        <div className="max-w-[1400px] mx-auto px-4 sm:px-6">
          <div className="flex items-center justify-between h-14">
            {/* Logo */}
            <Link to="/app" className="flex items-center gap-2 shrink-0">
              <AIWholesailLogo variant={lightMode ? 'light' : 'dark'} className="text-[28px]" />
            </Link>

            {/* Desktop Nav */}
            <div className="hidden lg:flex items-center gap-0.5">
              {navItems.map((item) => {
                const isActive = location.pathname === item.href;
                const isHighlight = Boolean((item as { highlight?: boolean }).highlight);
                const Icon = item.icon;
                return (
                  <Link
                    key={item.href}
                    to={item.href}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-[13px] transition-all duration-200 ${
                      isActive
                        ? lightMode
                          ? 'bg-cyan-500/15 text-cyan-800 font-medium ring-1 ring-cyan-600/30'
                          : 'bg-cyan-500/15 text-cyan-300 ring-1 ring-cyan-500/30'
                        : isHighlight
                        ? lightMode
                          ? 'text-cyan-700 hover:text-cyan-900 bg-cyan-500/10 hover:bg-cyan-500/20 font-medium ring-1 ring-cyan-600/25'
                          : 'text-cyan-400 hover:text-cyan-300 bg-cyan-500/[0.07] hover:bg-cyan-500/15 ring-1 ring-cyan-500/20'
                        : lightMode
                        ? 'text-slate-600 hover:text-slate-950 hover:bg-slate-100'
                        : 'text-neutral-400 hover:text-white hover:bg-white/[0.04]'
                    }`}
                  >
                    <Icon className="size-4" />
                    <span>{item.label}</span>
                    {item.label === 'Favorites' && favorites.length > 0 && (
                      <span
                        className={`ml-0.5 px-1.5 py-0.5 text-[10px] font-medium rounded-full ${
                          lightMode
                            ? 'bg-cyan-500/15 text-cyan-800'
                            : 'bg-cyan-500/20 text-cyan-400'
                        }`}
                      >
                        {favorites.length}
                      </span>
                    )}
                  </Link>
                );
              })}
            </div>

            {/* Right side */}
            <div className="flex items-center gap-2">
              {/* Trial badge */}
              {isTrialActive && trialDaysRemaining != null && (
                <div
                  className={`hidden sm:flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium border ${
                    lightMode
                      ? 'bg-amber-50 text-amber-700 border-amber-200'
                      : 'bg-amber-500/10 text-amber-400 border-amber-500/20'
                  }`}
                >
                  <IconClock className="size-3" />
                  {trialDaysRemaining}d trial
                </div>
              )}

              {/* Theme toggle */}
              <button
                type="button"
                onClick={toggleTheme}
                aria-label={lightMode ? 'Switch to dark mode' : 'Switch to light mode'}
                className={`inline-flex size-8 items-center justify-center rounded-md transition-colors ${
                  lightMode
                    ? 'text-slate-600 hover:text-slate-950 hover:bg-slate-100'
                    : 'text-neutral-400 hover:text-white hover:bg-white/[0.06]'
                }`}
                title={lightMode ? 'Switch to dark mode' : 'Switch to light mode'}
              >
                {lightMode ? <IconMoon className="size-4" /> : <IconSun className="size-4" />}
              </button>

              {/* Profile dropdown */}
              {user && (
                <div className="relative">
                  <button
                    type="button"
                    onClick={() => setProfileOpen(!profileOpen)}
                    className={`flex items-center gap-2 px-2 py-1.5 rounded-md transition-colors ${
                      lightMode
                        ? 'text-slate-700 hover:text-slate-950 hover:bg-slate-100'
                        : 'text-neutral-400 hover:text-white hover:bg-white/[0.04]'
                    }`}
                  >
                    <div
                      data-keep-dark="true"
                      className={`size-7 rounded-md flex items-center justify-center text-[10px] font-semibold text-white ${
                        lightMode
                          ? 'bg-slate-900 ring-1 ring-slate-900/10'
                          : 'bg-gradient-to-b from-neutral-700 to-neutral-800 ring-1 ring-white/10'
                      }`}
                    >
                      {initials}
                    </div>
                    <span className="hidden sm:block text-[13px]">{user.email?.split('@')[0]}</span>
                    <IconChevronDown className={`size-3.5 transition-transform duration-200 ${profileOpen ? 'rotate-180' : ''}`} />
                  </button>

                  <AnimatePresence>
                    {profileOpen && (
                      <>
                        <div className="fixed inset-0 z-40" onClick={() => setProfileOpen(false)} />
                        <motion.div
                          initial={{ opacity: 0, y: 4, scale: 0.98 }}
                          animate={{ opacity: 1, y: 0, scale: 1 }}
                          exit={{ opacity: 0, y: 4, scale: 0.98 }}
                          transition={{ duration: 0.15, ease: [0.23, 1, 0.32, 1] }}
                          className={`absolute right-0 top-full mt-2 w-56 z-50 rounded-xl p-1 border ${
                            lightMode
                              ? 'bg-white border-neutral-200 shadow-xl'
                              : 'bg-neutral-900 border-white/[0.08] ring-1 ring-white/10'
                          }`}
                          style={{
                            boxShadow: lightMode
                              ? '0 12px 32px rgba(15,23,42,0.12), 0 2px 6px rgba(15,23,42,0.06)'
                              : '0 8px 30px rgba(0,0,0,0.5), 0 2px 8px rgba(0,0,0,0.4), 0 1px 0 0 rgba(255,255,255,0.06) inset',
                          }}
                        >
                          <div className="px-3 py-2">
                            <p className={`text-sm font-medium ${lightMode ? 'text-slate-900' : 'text-white'}`}>
                              {user.fullName || user.email?.split('@')[0]}
                            </p>
                            <p className={`text-xs ${lightMode ? 'text-slate-500' : 'text-neutral-500'}`}>{user.email}</p>
                          </div>
                          <div className={`h-px my-1 ${lightMode ? 'bg-neutral-200' : 'bg-white/[0.06]'}`} />
                          <Link
                            to="/app/account"
                            onClick={() => setProfileOpen(false)}
                            className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-colors ${
                              lightMode
                                ? 'text-slate-700 hover:bg-slate-100 hover:text-slate-950'
                                : 'text-neutral-300 hover:bg-white/[0.06] hover:text-white'
                            }`}
                          >
                            <IconUser className={`size-4 ${lightMode ? 'text-slate-500' : 'text-neutral-500'}`} />
                            Account
                          </Link>
                          <button
                            type="button"
                            onClick={() => { handleManageSubscription(); setProfileOpen(false); }}
                            className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-colors w-full text-left ${
                              lightMode
                                ? 'text-slate-700 hover:bg-slate-100 hover:text-slate-950'
                                : 'text-neutral-300 hover:bg-white/[0.06] hover:text-white'
                            }`}
                          >
                            <IconCreditCard className={`size-4 ${lightMode ? 'text-slate-500' : 'text-neutral-500'}`} />
                            Manage Subscription
                          </button>
                          <div className={`h-px my-1 ${lightMode ? 'bg-neutral-200' : 'bg-white/[0.06]'}`} />
                          <button
                            type="button"
                            onClick={() => { handleSignOut(); setProfileOpen(false); }}
                            className={`flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm transition-colors w-full text-left ${
                              lightMode
                                ? 'text-red-600 hover:bg-red-50'
                                : 'text-red-400 hover:bg-red-500/10'
                            }`}
                          >
                            <IconLogout className="size-4" />
                            Sign Out
                          </button>
                        </motion.div>
                      </>
                    )}
                  </AnimatePresence>
                </div>
              )}

              {/* Mobile toggle */}
              <button
                type="button"
                className={`lg:hidden relative inline-flex size-9 items-center justify-center rounded-md transition-colors ${
                  lightMode
                    ? 'text-slate-600 hover:bg-slate-100 hover:text-slate-950'
                    : 'text-neutral-400 hover:bg-white/[0.06] hover:text-white'
                }`}
                onClick={() => setMobileOpen(!mobileOpen)}
              >
                {mobileOpen ? <IconX className="size-5" /> : <IconMenu2 className="size-5" />}
              </button>
            </div>
          </div>
        </div>

        {/* Mobile nav */}
        <AnimatePresence>
          {mobileOpen && (
            <motion.div
              initial={{ opacity: 0, height: 0 }}
              animate={{ opacity: 1, height: 'auto' }}
              exit={{ opacity: 0, height: 0 }}
              className={`overflow-hidden border-t lg:hidden ${
                lightMode ? 'border-neutral-200 bg-white' : 'border-white/[0.06]'
              }`}
            >
              <div className="px-4 py-3 space-y-1">
                {isTrialActive && trialDaysRemaining != null && (
                  <div
                    className={`flex items-center gap-1.5 px-3 py-2 mb-2 rounded-lg text-xs font-medium border ${
                      lightMode
                        ? 'bg-amber-50 text-amber-700 border-amber-200'
                        : 'bg-amber-500/10 text-amber-400 border-amber-500/20'
                    }`}
                  >
                    <IconClock className="size-3" />
                    {trialDaysRemaining} days left in trial
                  </div>
                )}
                {navItems.map((item) => {
                  const isActive = location.pathname === item.href;
                  const isHighlight = Boolean((item as { highlight?: boolean }).highlight);
                  const Icon = item.icon;
                  return (
                    <Link
                      key={item.href}
                      to={item.href}
                      onClick={() => setMobileOpen(false)}
                      className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm transition-colors ${
                        isActive
                          ? lightMode
                            ? 'bg-cyan-500/15 text-cyan-800 font-medium'
                            : 'bg-white/[0.08] text-white'
                          : isHighlight
                          ? lightMode
                            ? 'text-cyan-700 bg-cyan-500/10 font-medium'
                            : 'text-cyan-400 bg-cyan-500/[0.07]'
                          : lightMode
                          ? 'text-slate-600 hover:bg-slate-100 hover:text-slate-950'
                          : 'text-neutral-400 hover:bg-white/[0.04] hover:text-white'
                      }`}
                    >
                      <Icon className="size-4" />
                      {item.label}
                      {item.label === 'Favorites' && favorites.length > 0 && (
                        <span
                          className={`ml-auto px-1.5 py-0.5 text-[10px] rounded-full ${
                            lightMode ? 'bg-cyan-500/15 text-cyan-800' : 'bg-cyan-500/20 text-cyan-400'
                          }`}
                        >
                          {favorites.length}
                        </span>
                      )}
                    </Link>
                  );
                })}
                <div className={`h-px my-2 ${lightMode ? 'bg-neutral-200' : 'bg-white/[0.06]'}`} />
                <button
                  type="button"
                  onClick={() => { handleManageSubscription(); setMobileOpen(false); }}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm w-full transition-colors ${
                    lightMode
                      ? 'text-slate-600 hover:bg-slate-100 hover:text-slate-950'
                      : 'text-neutral-400 hover:bg-white/[0.04] hover:text-white'
                  }`}
                >
                  <IconCreditCard className="size-4" />
                  Manage Subscription
                </button>
                <button
                  type="button"
                  onClick={() => { handleSignOut(); setMobileOpen(false); }}
                  className={`flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm w-full transition-colors ${
                    lightMode ? 'text-red-600 hover:bg-red-50' : 'text-red-400 hover:bg-red-500/10'
                  }`}
                >
                  <IconLogout className="size-4" />
                  Sign Out
                </button>
              </div>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </nav>
  );
}
