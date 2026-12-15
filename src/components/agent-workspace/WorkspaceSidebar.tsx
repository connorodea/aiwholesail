import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight, Bookmark, KanbanSquare, MapPin, MoreHorizontal, Plus, Search, Trash2, Users, X,
} from 'lucide-react';
import {
  AGENT_DETAILS, AGENT_IDS, type AgentConfig, type InvestmentAgent, type SavedLead, type Workspace,
} from '@/lib/investment-research';
import { AgentOrb } from './AgentPrimitives';
import { useDrawer } from './useDrawer';
import { AGENT_ICONS, FOCUS } from './utils';

type WorkspaceGroup = { label: string; items: Workspace[] };

type Props = {
  email: string;
  navOpen: boolean;
  onCloseNav: () => void;
  agent: InvestmentAgent;
  onSelectAgent: (id: InvestmentAgent) => void;
  onNewMarket: () => void;
  workspace: Workspace | null;
  activeId: string | null;
  saved: SavedLead[];
  groups: WorkspaceGroup[];
  onSelectWorkspace: (id: string) => void;
  onRemoveWorkspace: (ws: Workspace) => void;
  onOpenCalculator: (address: string, price: number | null) => void;
  config: AgentConfig | null;
  remaining: number | null;
};

export function WorkspaceSidebar({
  email,
  navOpen,
  onCloseNav,
  agent,
  onSelectAgent,
  onNewMarket,
  workspace,
  activeId,
  saved,
  groups,
  onSelectWorkspace,
  onRemoveWorkspace,
  onOpenCalculator,
  config,
  remaining,
}: Props) {
  const { closeButton, dismiss, onKeyDown, onBlur } = useDrawer(navOpen, onCloseNav);

  return (
    <>
      {navOpen && (
        <button
          type="button"
          tabIndex={-1}
          onMouseDown={event => event.preventDefault()}
          aria-label="Close menu"
          className="fixed inset-0 z-30 bg-black/65 backdrop-blur-sm md:hidden"
          onClick={dismiss}
        />
      )}
      <aside
        onKeyDown={onKeyDown}
        onBlur={onBlur}
        id="market-sidebar"
        aria-label="Markets and history"
        className={`fixed inset-y-0 left-0 z-40 flex w-[min(18rem,calc(100vw-3rem))] flex-col overflow-y-auto border-r border-white/[0.07] bg-[#08090a]/95 backdrop-blur-2xl transition-transform duration-200 ease-out motion-reduce:transition-none shrink-0 md:visible md:static md:w-72 md:translate-x-0 md:bg-white/[0.025] md:backdrop-blur-xl ${
          navOpen ? 'translate-x-0' : 'invisible -translate-x-full'
        }`}
      >
        {/* Top brand bar */}
        <div className="flex h-14 shrink-0 items-center justify-between px-4">
          <Link to="/" className={`flex min-h-[44px] items-center gap-2.5 rounded-lg ${FOCUS}`}>
            <AgentOrb size="sm" />
            <span className="text-[15px] font-semibold tracking-[-0.015em] text-white">
              AIWholesail <span className="text-cyan-400">Agent</span>
            </span>
          </Link>
          <button
            type="button"
            className={`grid min-h-[44px] min-w-[44px] place-items-center rounded-xl text-white/60 transition-colors hover:bg-white/[0.06] hover:text-white md:hidden ${FOCUS}`}
            ref={closeButton}
            onClick={dismiss}
            aria-label="Close menu"
          >
            <X size={18} />
          </button>
        </div>

        {/* New market action */}
        <div className="px-3 pb-1">
          <button
            type="button"
            onClick={onNewMarket}
            className={`flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-white/[0.09] bg-white/[0.05] px-3.5 text-[14px] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.06)] transition-colors hover:border-white/[0.15] hover:bg-white/[0.09] ${FOCUS}`}
          >
            <Plus size={16} className="text-cyan-400" />
            <span>New market</span>
          </button>
        </div>

        {/* SF-sidebar style Agent switcher */}
        <nav aria-label="Agents" className="mt-3 space-y-0.5 px-3">
          {AGENT_IDS.map((id) => {
            const Icon = AGENT_ICONS[id];
            const active = id === agent;
            return (
              <button
                key={id}
                type="button"
                onClick={() => {
                  onSelectAgent(id);
                  onCloseNav();
                }}
                aria-current={active ? 'true' : undefined}
                className={`flex min-h-[44px] w-full items-center gap-2.5 rounded-lg px-2.5 text-[14px] transition-colors ${
                  active
                    ? 'bg-white/[0.08] font-medium text-white shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]'
                    : 'text-white/60 hover:bg-white/[0.04] hover:text-white'
                } ${FOCUS}`}
              >
                <Icon size={16} className={active ? 'text-cyan-400' : 'text-white/60'} />
                <span>{AGENT_DETAILS[id].name}</span>
              </button>
            );
          })}
        </nav>

        <div className="mx-4 my-3.5 border-t border-white/[0.06]" />

        {/* Markets & saved leads history */}
        <div className="min-h-32 flex-1 overflow-y-auto px-3 py-1">
          {workspace && saved.length > 0 && (
            <SidebarGroup label={`Saved leads · ${workspace.location}`} icon={<Bookmark size={11} />}>
              {saved.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  onClick={() => {
                    onOpenCalculator(l.address, l.price);
                    onCloseNav();
                  }}
                  className={`flex min-h-[44px] w-full items-center rounded-lg px-2.5 text-left text-[13px] text-white/65 transition-colors hover:bg-white/[0.05] hover:text-white ${FOCUS}`}
                  title={l.address}
                >
                  <span className="truncate">{l.address}</span>
                </button>
              ))}
            </SidebarGroup>
          )}
          {groups.length === 0 && (
            <p className="px-2.5 text-[13px] text-white/60">Markets you research appear here.</p>
          )}
          {groups.map((g) => (
            <SidebarGroup key={g.label} label={g.label}>
              {g.items.map((ws) => {
                const isSelected = ws.id === activeId;
                return (
                  <div
                    key={ws.id}
                    className={`group flex items-center rounded-lg transition-colors ${
                      isSelected ? 'bg-white/[0.08] shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]' : 'hover:bg-white/[0.04]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectWorkspace(ws.id);
                        onCloseNav();
                      }}
                      aria-current={isSelected ? 'page' : undefined}
                      className={`flex min-h-[44px] min-w-0 flex-1 items-center gap-2 rounded-lg px-2.5 text-left text-[13px] ${
                        isSelected ? 'font-medium text-white' : 'text-white/60 group-hover:text-white'
                      } ${FOCUS}`}
                    >
                      <MapPin size={13} className={`shrink-0 ${isSelected ? 'text-cyan-400' : 'text-white/60'}`} />
                      <span className="truncate">{ws.location}</span>
                      {!!ws.run_count && (
                        <span className="ml-auto shrink-0 text-[11px] tabular-nums text-white/60">
                          {ws.run_count}
                        </span>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveWorkspace(ws)}
                      aria-label={`Delete ${ws.location}`}
                      className={`mr-1 grid size-11 shrink-0 place-items-center rounded-md text-white/60 transition-colors hover:bg-white/[0.06] hover:text-white ${FOCUS}`}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                );
              })}
            </SidebarGroup>
          ))}
        </div>

        {/* Bottom utility stack */}
        <div className="space-y-2.5 border-t border-white/[0.07] p-3">
          <AllowanceCard config={config} remaining={remaining} />
          <div className="grid grid-cols-3 gap-1 rounded-xl border border-white/[0.06] bg-white/[0.025] p-1 text-[11px]">
            <ToolLink to="/app/pipeline" icon={<KanbanSquare size={15} />} label="Pipeline" />
            <ToolLink to="/app/buyers" icon={<Users size={15} />} label="Buyers" />
            <ToolLink to="/app/search" icon={<Search size={15} />} label="Search" />
          </div>
          <Link
            to="/account"
            className={`flex min-h-[44px] items-center gap-2.5 rounded-xl px-2.5 text-[13px] text-white/70 transition-colors hover:bg-white/[0.05] hover:text-white ${FOCUS}`}
          >
            <span className="grid size-7 shrink-0 place-items-center rounded-full bg-white/[0.1] text-[11px] font-semibold uppercase text-white ring-1 ring-white/[0.08]">
              {email.slice(0, 1) || '?'}
            </span>
            <span className="truncate">{email}</span>
            <MoreHorizontal size={15} className="ml-auto shrink-0 text-white/60" />
          </Link>
        </div>
      </aside>
    </>
  );
}

function SidebarGroup({
  label,
  icon,
  children,
}: {
  label: string;
  icon?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className="mb-4 last:mb-0">
      <div className="mb-1.5 flex items-center gap-1.5 px-2.5 text-[11px] font-semibold uppercase tracking-[0.06em] text-white/60">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <div className="space-y-0.5">{children}</div>
    </div>
  );
}

function ToolLink({ to, icon, label }: { to: string; icon: ReactNode; label: string }) {
  return (
    <Link
      to={to}
      className={`flex min-h-[44px] flex-col items-center justify-center gap-1 rounded-lg px-1 py-1.5 font-medium text-white/60 transition-colors hover:bg-white/[0.06] hover:text-white ${FOCUS}`}
    >
      {icon}
      <span>{label}</span>
    </Link>
  );
}

function AllowanceCard({
  config,
  remaining,
}: {
  config: AgentConfig | null;
  remaining: number | null;
}) {
  if (!config) return null;
  if (!config.enabled) {
    return (
      <div className="rounded-2xl border border-white/[0.07] bg-white/[0.035] px-3.5 py-3 text-[12px] leading-[1.45] text-white/60 shadow-[inset_0_1px_0_rgba(255,255,255,0.04)]">
        Research is not enabled on this server yet.
      </div>
    );
  }
  const trialOrNone = config.tier === 'trial' || config.tier === 'none' || Boolean(config.is_trial);
  const credits = remaining ?? config.remaining_today ?? null;
  return (
    <div className="rounded-2xl border border-white/[0.07] bg-white/[0.035] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] divide-y divide-white/[0.06]">
      <div className="px-3.5 py-3">
        <div className="flex items-center gap-2 text-[13px] font-semibold text-white">
          <span className="size-2 shrink-0 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(0,196,200,0.85)]" />
          <span className="capitalize">
            {config.tier === 'none'
              ? 'No active plan'
              : config.is_trial || config.tier === 'trial' ? `${config.tier === 'trial' ? 'Free' : config.tier} trial` : `${config.tier} plan`}
          </span>
        </div>
        <p className="mt-1 text-[12px] leading-[1.4] tabular-nums text-white/60">
          {credits === null
            ? 'Daily research credits reset at midnight UTC.'
            : `${credits} research credit${credits === 1 ? '' : 's'} left today.`}
        </p>
      </div>
      {trialOrNone && (
        <Link
          to="/pricing"
          className={`flex min-h-[44px] items-center justify-between px-3.5 py-2 text-[12px] font-medium text-cyan-300 transition-colors hover:bg-white/[0.04] hover:text-cyan-200 ${FOCUS}`}
        >
          <span>{config.tier === 'none' ? 'Start free trial' : 'Upgrade for more research'}</span>
          <ArrowRight size={13} />
        </Link>
      )}
    </div>
  );
}
