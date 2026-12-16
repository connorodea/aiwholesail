import { useState } from 'react';
import { BookmarkCheck, X } from 'lucide-react';
import InvestmentWorksheet from '@/components/InvestmentWorksheet';
import type { InvestmentAgent, SavedLead, Workspace } from '@/lib/investment-research';
import { useDrawer } from './useDrawer';
import { FOCUS, usd } from './utils';

type Props = {
  workspace: Workspace;
  agent: InvestmentAgent;
  deskOpen: boolean;
  onCloseDesk: () => void;
  subject: { address: string; price: number | null };
  saved: SavedLead[];
  onSaveContext: (patch: { criteria?: string; property?: string }) => void;
  onOpenCalculator: (address: string, price: number | null) => void;
  onAddToPipeline: (lead: SavedLead) => void;
  onRemoveLead: (lead: SavedLead) => void;
};

export function DealDesk({
  workspace,
  agent,
  deskOpen,
  onCloseDesk,
  subject,
  saved,
  onSaveContext,
  onOpenCalculator,
  onAddToPipeline,
  onRemoveLead,
}: Props) {
  const { closeButton, dismiss, onKeyDown, onBlur } = useDrawer(deskOpen, onCloseDesk);

  return (
    <>
      {deskOpen && (
        <button
          type="button"
          tabIndex={-1}
          onMouseDown={event => event.preventDefault()}
          aria-label="Close deal desk"
          className="fixed inset-0 z-30 bg-black/70 xl:hidden"
          onClick={dismiss}
        />
      )}
      <aside
        onKeyDown={onKeyDown}
        onBlur={onBlur}
        id="deal-desk"
        aria-label="Deal desk"
        data-open={deskOpen}
        className={`lg-desk-shell fixed inset-y-0 right-0 z-40 flex min-h-0 w-[min(22rem,calc(100vw-3rem))] shrink-0 flex-col overflow-hidden border-l border-white/[0.14] pt-[env(safe-area-inset-top)] transition-transform duration-200 ease-out motion-reduce:transition-none xl:visible xl:relative xl:inset-auto xl:z-10 xl:my-3 xl:mr-3 xl:w-[22.5rem] xl:translate-x-0 xl:rounded-[26px] xl:border-0 xl:pt-0 ${
          deskOpen ? 'translate-x-0' : 'invisible translate-x-full'
        }`}
      >
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-white/[0.12] px-4">
          <h2 className="text-[15px] font-semibold tracking-[-0.01em] text-white">Deal desk</h2>
          <button
            type="button"
            ref={closeButton}
            onClick={dismiss}
            className={`lg-btn grid min-h-[44px] min-w-[44px] place-items-center rounded-full text-white/85 hover:text-white xl:hidden ${FOCUS}`}
            aria-label="Close deal desk"
          >
            <X size={17} />
          </button>
        </div>

        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))] xl:pb-4">
          <ContextForm key={workspace.id} workspace={workspace} onSave={onSaveContext} />

          {agent !== 'market' && (
            <InvestmentWorksheet
              agent={agent}
              workspaceId={workspace.id}
              subject={subject.address}
              observedPrice={subject.price}
            />
          )}

          <section aria-labelledby="saved-title">
            <div className="mb-2 flex items-center justify-between px-1">
              <h3 id="saved-title" className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.06em] text-white/75">
                <BookmarkCheck size={13} className="text-cyan-300" />
                <span>Saved leads ({saved.length})</span>
              </h3>
            </div>
            {saved.length === 0 ? (
              <div className="lg-surface rounded-2xl px-4 py-3.5 text-[13px] leading-[1.45] text-white/75">
                Save leads from research results to keep them with this market.
              </div>
            ) : (
              <ul className="lg-surface overflow-hidden rounded-2xl divide-y divide-white/[0.12]">
                {saved.map((l) => (
                  <li key={l.id} className="p-3.5">
                    <div className="flex items-start justify-between gap-2.5">
                      <span className="min-w-0 break-words text-[14px] font-medium leading-[1.35] text-white">
                        {l.address}
                      </span>
                      <span className="shrink-0 text-[13px] font-semibold tabular-nums text-white/95">
                        {l.price == null ? 'Price unknown' : usd(l.price)}
                      </span>
                    </div>
                    {l.observation_date && (
                      <p className="mt-1 text-[12px] text-white/75">Observed {l.observation_date}</p>
                    )}
                    <div className="mt-2.5 flex flex-wrap items-center gap-1.5 text-[12px]">
                      <button
                        type="button"
                        onClick={() => onOpenCalculator(l.address, l.price)}
                        className={`lg-btn-teal min-h-[44px] rounded-full px-3 font-medium text-cyan-200 hover:text-white ${FOCUS}`}
                      >
                        Run numbers
                      </button>
                      <button
                        type="button"
                        onClick={() => onAddToPipeline(l)}
                        className={`lg-btn min-h-[44px] rounded-full px-3 font-medium text-white/90 hover:text-white ${FOCUS}`}
                      >
                        Add to pipeline
                      </button>
                      {l.source_url && (
                        <a
                          href={l.source_url}
                          target="_blank"
                          rel="noopener noreferrer nofollow"
                          className={`inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full px-2.5 text-white/75 transition-colors hover:bg-white/[0.08] hover:text-white ${FOCUS}`}
                        >
                          Source
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => onRemoveLead(l)}
                        className={`ml-auto min-h-[44px] min-w-[44px] rounded-full px-2.5 text-white/75 transition-colors hover:bg-white/[0.08] hover:text-white ${FOCUS}`}
                      >
                        Remove
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      </aside>
    </>
  );
}

function ContextForm({
  workspace,
  onSave,
}: {
  workspace: Workspace;
  onSave: (p: { criteria?: string; property?: string }) => void;
}) {
  const [criteria, setCriteria] = useState(workspace.criteria);
  const [property, setProperty] = useState(workspace.property);

  return (
    <section aria-labelledby="ctx-title">
      <div className="mb-2 px-1">
        <h3 id="ctx-title" className="text-[12px] font-semibold uppercase tracking-[0.06em] text-white/75">
          Your buy box
        </h3>
        <p className="mt-0.5 text-[12px] text-white/75">
          Shared by all three agents in {workspace.location}.
        </p>
      </div>

      {/* Liquid Glass Inset Grouped form card */}
      <div className="lg-surface lg-surface-control overflow-hidden rounded-2xl divide-y divide-white/40">
        <div className="px-3.5 py-2.5 transition-[background-color,box-shadow] focus-within:bg-white/[0.05] focus-within:shadow-[inset_2px_0_0_0_rgba(93,227,231,0.9)]">
          <label htmlFor="ctx-criteria" className="block text-[12px] font-medium !text-white/75">
            Budget & criteria
          </label>
          <textarea
            id="ctx-criteria"
            value={criteria}
            maxLength={600}
            onChange={(e) => setCriteria(e.target.value)}
            onBlur={() => criteria !== workspace.criteria && onSave({ criteria })}
            placeholder="e.g. Under $120k, 3 bed SFH, $30k min profit"
            className="mt-1 min-h-[76px] w-full resize-y rounded-md !border-0 !border-transparent !bg-transparent p-0 text-[14px] leading-[1.45] !text-white !shadow-none placeholder:!text-white/70 focus:!border-transparent focus:!shadow-none focus-visible:!outline focus-visible:!outline-2 focus-visible:!outline-cyan-300"
          />
        </div>

        <div className="px-3.5 py-2.5 transition-[background-color,box-shadow] focus-within:bg-white/[0.05] focus-within:shadow-[inset_2px_0_0_0_rgba(93,227,231,0.9)]">
          <label htmlFor="ctx-property" className="block text-[12px] font-medium !text-white/75">
            Default property focus (optional)
          </label>
          <input
            id="ctx-property"
            value={property}
            maxLength={240}
            onChange={(e) => setProperty(e.target.value)}
            onBlur={() => property !== workspace.property && onSave({ property })}
            placeholder="Street address"
            className="mt-0.5 h-11 w-full rounded-md !border-0 !border-transparent !bg-transparent p-0 text-[14px] !text-white !shadow-none placeholder:!text-white/70 focus:!border-transparent focus:!shadow-none focus-visible:!outline focus-visible:!outline-2 focus-visible:!outline-cyan-300"
          />
        </div>
      </div>

      <p className="mt-2 px-1 text-[11px] leading-[1.45] text-white/75">
        Do not enter private personal details. Text is sent to the research provider.
      </p>
    </section>
  );
}
