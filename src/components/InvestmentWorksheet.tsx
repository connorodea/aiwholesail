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
    <section aria-labelledby="uw-title" className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
      <div className="flex items-center gap-2">
        <Calculator className="size-4 text-cyan-400" aria-hidden />
        <h3 id="uw-title" className="text-sm font-semibold text-white">{mode === 'wholesale' ? 'Offer & assignment math' : 'Flip profit math'}</h3>
      </div>
      <p className="mt-1 text-xs leading-relaxed text-neutral-400">
        {subject ? <>For <span className="text-neutral-200">{subject}</span>. </> : null}
        Enter numbers you verified. The agent never fills these in for you.
      </p>
      {observedPrice != null && (
        <button type="button" onClick={() => setValues(v => ({ ...v, acquisition: String(observedPrice) }))}
          className="mt-3 w-full rounded-lg border border-cyan-500/30 bg-cyan-500/5 px-3 py-2 text-left text-xs text-cyan-300 hover:bg-cyan-500/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500">
          Use observed asking price {usd(observedPrice)} as purchase price
        </button>
      )}
      <div className="mt-3 grid grid-cols-1 gap-2.5">
        {FIELDS.filter(([k]) => visible.includes(k)).map(([key, label, hint]) => (
          <label key={key} className="block text-xs font-medium text-neutral-300">
            {label}
            <div className="relative mt-1">
              <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-neutral-500">$</span>
              <input type="number" min={0} max={1000000000} step="any" inputMode="decimal" value={values[key]}
                placeholder={key === 'wholesaleCosts' ? 'Unknown' : '0'}
                onChange={e => { setSaveState('idle'); setValues(v => ({ ...v, [key]: e.target.value })); }}
                className="w-full rounded-lg border border-white/10 bg-black/40 py-2 pl-6 pr-2 text-sm tabular-nums text-white placeholder:text-neutral-600 focus:border-cyan-500/60 focus:outline-none focus:ring-1 focus:ring-cyan-500/60" />
            </div>
            {hint && <span className="mt-0.5 block text-[11px] font-normal text-neutral-500">{hint}</span>}
          </label>
        ))}
      </div>

      {result && !result.ok && <ul role="alert" className="mt-3 space-y-1 text-xs text-red-400">{result.errors.map(e => <li key={e}>{e}</li>)}</ul>}
      {result?.ok && (
        <div className="mt-4 border-t border-white/10 pt-4" aria-live="polite">
          {mode === 'wholesale' ? (
            <dl className="space-y-1.5 text-sm">
              <Row label="End buyer's max price" value={usd(result.wholesale.buyerMax)} />
              <Row label="Your maximum contract offer" value={usd(result.wholesale.maxContract)} strong />
              <Row label="Spread at your purchase price" value={usd(result.wholesale.potentialAssignment)} />
              {!result.wholesale.feasible && <p className="text-xs text-red-400">These numbers do not support a positive offer.</p>}
              {result.wholesale.feasible && !result.wholesale.contractWithinMax && <p className="text-xs text-amber-400">Purchase price is above your maximum offer.</p>}
            </dl>
          ) : (
            <dl className="space-y-1.5 text-sm">
              <Row label="Total project cost" value={usd(result.flip.projectCost)} />
              <Row label="Estimated profit" value={usd(result.flip.net)} strong />
              <Row label="ROI on total cost" value={result.flip.roi === null ? 'N/A' : `${result.flip.roi.toFixed(1)}%`} />
              <div className="pt-2 text-[11px] font-semibold uppercase tracking-wide text-neutral-500">Scenarios</div>
              <Row label={`ARV −${SCENARIO_ARV_SHIFT * 100}%`} value={usd(result.flip.scenarios.downside)} />
              <Row label={`ARV +${SCENARIO_ARV_SHIFT * 100}%`} value={usd(result.flip.scenarios.upside)} />
              <Row label={`Rehab +${SCENARIO_REHAB_SHOCK * 100}%`} value={usd(result.flip.scenarios.rehabShock)} />
              <Row label="Both (worst case)" value={usd(result.flip.scenarios.worstCase)} />
            </dl>
          )}
          {result.assumptions.map(a => <p key={a} className="mt-2 text-xs text-amber-300/90">{a}</p>)}
          <details className="mt-3 text-[11px] text-neutral-500">
            <summary className="cursor-pointer">How this is calculated ({FORMULA_VERSION})</summary>
            {mode === 'wholesale'
              ? <p className="mt-1 leading-relaxed">Buyer max = ARV − rehab − holding − resale − buyer profit. Max offer = buyer max − assignment fee − your costs. No 70% rule is applied.</p>
              : <p className="mt-1 leading-relaxed">Project cost = purchase + rehab + holding + resale. Profit = ARV − project cost. ROI = profit ÷ project cost. Pre-tax.</p>}
          </details>
          {workspaceId && (
            <button type="button" onClick={save} disabled={saveState === 'saving'}
              className="mt-3 inline-flex w-full items-center justify-center gap-2 rounded-lg border border-white/10 px-3 py-2 text-xs font-medium text-white hover:border-cyan-500/50 disabled:opacity-50">
              {saveState === 'saving' ? <Loader2 className="size-3.5 animate-spin" /> : saveState === 'saved' ? <Check className="size-3.5 text-cyan-400" /> : null}
              {saveState === 'saved' ? 'Saved to this market' : saveState === 'error' ? 'Save failed — retry' : 'Save numbers'}
            </button>
          )}
        </div>
      )}
      <p className="mt-3 text-[11px] leading-relaxed text-neutral-500">Estimates only. Not an appraisal, offer, or financial advice.</p>
    </section>
  );
}

function Row({ label, value, strong = false }: { label: string; value: string; strong?: boolean }) {
  return <div className={`flex justify-between gap-3 ${strong ? 'font-semibold text-white' : 'text-neutral-300'}`}><dt>{label}</dt><dd className="tabular-nums">{value}</dd></div>;
}
