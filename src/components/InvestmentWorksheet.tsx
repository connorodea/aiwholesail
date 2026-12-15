import { useEffect, useMemo, useState } from 'react';
import { Calculator, Check, Loader2 } from 'lucide-react';
import { FORMULA_VERSION, SCENARIO_ARV_SHIFT, SCENARIO_REHAB_SHOCK, underwrite } from '@/lib/investment-underwriting.js';
import { investmentApi, type InvestmentAgent } from '@/lib/investment-research';

const FIELDS = [
  ['arv', 'After-repair value (ARV)', 'From closed sold comps you verified'],
  ['acquisition', 'Purchase / contract price', ''],
  ['rehab', 'Renovation budget', ''],
  ['holding', 'Financing, holding & closing', 'Interest, points, taxes, insurance, utilities'],
  ['selling', 'Resale costs', 'Commissions, concessions, closing'],
  ['targetProfit', "End buyer's required profit", ''],
  ['assignment', 'Your target assignment fee', ''],
  ['wholesaleCosts', 'Your transaction costs', 'Leave empty if unknown'],
] as const;
type Field = typeof FIELDS[number][0];
type Values = Record<Field, string>;
const EMPTY: Values = { arv: '', acquisition: '', rehab: '', holding: '', selling: '', targetProfit: '', assignment: '', wholesaleCosts: '' };
const usd = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);
const FLIP_FIELDS: Field[] = ['arv', 'acquisition', 'rehab', 'holding', 'selling'];
const WHOLESALE_FIELDS: Field[] = ['arv', 'acquisition', 'rehab', 'holding', 'selling', 'targetProfit', 'assignment', 'wholesaleCosts'];

type Props = { agent: InvestmentAgent; workspaceId: string | null; subject: string; observedPrice: number | null };

export default function InvestmentWorksheet({ agent, workspaceId, subject, observedPrice }: Props) {
  const mode = agent === 'wholesale' ? 'wholesale' : 'flip';
  const [values, setValues] = useState<Values>(EMPTY);
  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');

  useEffect(() => {
    setValues(EMPTY); setSaveState('idle');
    if (!workspaceId) return;
    let live = true;
    investmentApi.getUnderwriting(workspaceId, subject).then(saved => {
      if (!live || !saved) return;
      const next = { ...EMPTY };
      for (const [k, v] of Object.entries(saved.inputs)) if (k in next && v != null) next[k as Field] = String(v);
      setValues(next);
    }).catch(() => {});
    return () => { live = false; };
  }, [workspaceId, subject]);

  const visible = mode === 'wholesale' ? WHOLESALE_FIELDS : FLIP_FIELDS;
  const num = (k: Field) => (values[k].trim() === '' ? undefined : Number(values[k]));
  const ready = visible.filter(k => k !== 'wholesaleCosts').every(k => values[k].trim() !== '');
  const result = useMemo(() => ready ? underwrite({
    arv: num('arv'), acquisition: num('acquisition'), rehab: num('rehab'), holding: num('holding'), selling: num('selling'),
    targetProfit: mode === 'wholesale' ? num('targetProfit') : 0, assignment: mode === 'wholesale' ? num('assignment') : 0,
    wholesaleCosts: values.wholesaleCosts.trim() === '' ? null : Number(values.wholesaleCosts),
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }) : null, [values, mode, ready]);

  async function save() {
    if (!workspaceId || !result?.ok) return;
    setSaveState('saving');
    const inputs: Record<string, number | null> = {};
    for (const k of visible) inputs[k] = values[k].trim() === '' ? null : Number(values[k]);
    try {
      await investmentApi.saveUnderwriting(workspaceId, { subject, inputs, outputs: mode === 'wholesale' ? result.wholesale : result.flip, formula_version: FORMULA_VERSION, mode });
      setSaveState('saved');
    } catch { setSaveState('error'); }
  }

  return (
    <section aria-labelledby="uw-title">
      <div className="mb-2 px-1">
        <div className="flex items-center gap-1.5">
          <Calculator className="size-3.5 text-cyan-400" aria-hidden />
          <h3 id="uw-title" className="text-[12px] font-semibold uppercase tracking-[0.06em] text-white/45">
            {mode === 'wholesale' ? 'Offer & assignment math' : 'Flip profit math'}
          </h3>
        </div>
        <p className="mt-1 text-[12px] leading-[1.45] text-white/55">
          {subject ? <>For <span className="font-medium text-white/90">{subject}</span>. </> : null}
          Enter numbers you verified. The agent never fills these in for you.
        </p>
      </div>

      {observedPrice != null && (
        <button
          type="button"
          onClick={() => setValues(v => ({ ...v, acquisition: String(observedPrice) }))}
          className="mb-2.5 flex min-h-[44px] w-full items-center rounded-2xl border border-cyan-500/25 bg-cyan-500/[0.09] px-3.5 py-2.5 text-left text-[13px] font-medium text-cyan-300 transition-colors hover:bg-cyan-500/[0.15] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-[#08090a]"
        >
          Use observed asking price {usd(observedPrice)} as purchase price
        </button>
      )}

      {/* iOS Inset Grouped numeric form */}
      <div className="overflow-hidden rounded-2xl border border-white/[0.07] bg-white/[0.035] shadow-[inset_0_1px_0_rgba(255,255,255,0.04)] divide-y divide-white/[0.07]">
        {FIELDS.filter(([k]) => visible.includes(k)).map(([key, label, hint]) => (
          <label
            key={key}
            className="block px-3.5 py-2.5 transition-[background-color,box-shadow] focus-within:bg-white/[0.045] focus-within:shadow-[inset_2px_0_0_0_rgba(0,196,200,0.85)]"
          >
            <span className="block text-[12px] font-medium !text-white/60">{label}</span>
            <div className="relative mt-0.5 flex h-11 items-center">
              <span className="pointer-events-none select-none pr-1.5 text-[15px] text-white/40">$</span>
              <input
                type="number"
                min={0}
                max={1000000000}
                step="any"
                inputMode="decimal"
                value={values[key]}
                placeholder={key === 'wholesaleCosts' ? 'Unknown' : '0'}
                onChange={e => { setSaveState('idle'); setValues(v => ({ ...v, [key]: e.target.value })); }}
                className="no-spinner h-11 w-full !border-0 !border-transparent !bg-transparent p-0 text-[15px] tabular-nums !text-white !shadow-none placeholder:!text-white/35 focus:!border-transparent focus:!shadow-none focus:outline-none"
              />
            </div>
            {hint && <span className="mt-0.5 block text-[11px] font-normal leading-[1.4] text-white/45">{hint}</span>}
          </label>
        ))}
      </div>

      {result && !result.ok && (
        <ul role="alert" className="mt-3 space-y-1 rounded-2xl border border-red-500/25 bg-red-500/[0.08] px-3.5 py-2.5 text-[12px] text-red-200">
          {result.errors.map(e => <li key={e}>{e}</li>)}
        </ul>
      )}

      {result?.ok && (
        <div
          className="mt-3 rounded-2xl border border-white/[0.08] bg-white/[0.04] p-4 shadow-[inset_0_1px_0_rgba(255,255,255,0.05)]"
          aria-live="polite"
        >
          {mode === 'wholesale' ? (
            <dl className="space-y-2 text-[13px]">
              <Row label="End buyer's max price" value={usd(result.wholesale.buyerMax)} />
              <Row label="Your maximum contract offer" value={usd(result.wholesale.maxContract)} strong />
              <Row label="Spread at your purchase price" value={usd(result.wholesale.potentialAssignment)} />
              {!result.wholesale.feasible && <p className="pt-1 text-[12px] text-red-300">These numbers do not support a positive offer.</p>}
              {result.wholesale.feasible && !result.wholesale.contractWithinMax && <p className="pt-1 text-[12px] text-amber-300">Purchase price is above your maximum offer.</p>}
            </dl>
          ) : (
            <dl className="space-y-2 text-[13px]">
              <Row label="Total project cost" value={usd(result.flip.projectCost)} />
              <Row label="Estimated profit" value={usd(result.flip.net)} strong />
              <Row label="ROI on total cost" value={result.flip.roi === null ? 'N/A' : `${result.flip.roi.toFixed(1)}%`} />
              <div className="border-t border-white/[0.07] pt-3 text-[11px] font-semibold uppercase tracking-[0.06em] text-white/45">
                Scenarios
              </div>
              <Row label={`ARV −${SCENARIO_ARV_SHIFT * 100}%`} value={usd(result.flip.scenarios.downside)} />
              <Row label={`ARV +${SCENARIO_ARV_SHIFT * 100}%`} value={usd(result.flip.scenarios.upside)} />
              <Row label={`Rehab +${SCENARIO_REHAB_SHOCK * 100}%`} value={usd(result.flip.scenarios.rehabShock)} />
              <Row label="Both (worst case)" value={usd(result.flip.scenarios.worstCase)} />
            </dl>
          )}
          {result.assumptions.map(a => <p key={a} className="mt-2.5 text-[12px] leading-[1.45] text-amber-300/90">{a}</p>)}
          <details className="mt-3 border-t border-white/[0.07] pt-2.5 text-[12px] text-white/50">
            <summary className="cursor-pointer hover:text-white/80">How this is calculated ({FORMULA_VERSION})</summary>
            {mode === 'wholesale'
              ? <p className="mt-1.5 leading-[1.5] text-white/55">Buyer max = ARV − rehab − holding − resale − buyer profit. Max offer = buyer max − assignment fee − your costs. No 70% rule is applied.</p>
              : <p className="mt-1.5 leading-[1.5] text-white/55">Project cost = purchase + rehab + holding + resale. Profit = ARV − project cost. ROI = profit ÷ project cost. Pre-tax.</p>}
          </details>
          {workspaceId && (
            <button
              type="button"
              onClick={save}
              disabled={saveState === 'saving'}
              className="mt-3 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-white/[0.08] px-3.5 text-[13px] font-semibold text-white transition-colors hover:bg-white/[0.14] disabled:cursor-not-allowed disabled:bg-white/[0.05] disabled:text-white/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-400/80 focus-visible:ring-offset-2 focus-visible:ring-offset-[#08090a]"
            >
              {saveState === 'saving' ? <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" /> : saveState === 'saved' ? <Check className="size-3.5 text-cyan-400" /> : null}
              {saveState === 'saved' ? 'Saved to this market' : saveState === 'error' ? 'Save failed — retry' : 'Save numbers'}
            </button>
          )}
        </div>
      )}

      <p className="mt-2.5 px-1 text-[11px] leading-[1.45] text-white/45">
        Estimates only. Not an appraisal, offer, or financial advice.
      </p>
    </section>
  );
}

function Row({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className={`flex items-baseline justify-between gap-3 ${strong ? 'text-[14px] font-semibold text-white' : 'text-white/70'}`}>
      <dt>{label}</dt>
      <dd className={`tabular-nums ${strong ? 'text-cyan-300' : 'text-white/90'}`}>{value}</dd>
    </div>
  );
}
