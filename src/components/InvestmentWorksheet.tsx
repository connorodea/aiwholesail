import { useState } from 'react';
import { calculateInvestment } from '@/lib/investment-underwriting.js';
import type { InvestmentAgent } from '@/lib/investment-research';

const fields = [
  ['arv','After-repair value'], ['acquisition','Purchase / contract price'], ['rehab','Renovation costs'],
  ['holding','Financing, holding & acquisition costs'], ['selling','Resale costs'],
  ['targetProfit','Buyer target profit'], ['assignment','Target assignment fee'],
] as const;
type Field = typeof fields[number][0];
const currency = (n: number) => new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 }).format(n);

export default function InvestmentWorksheet({ agent }: { agent: InvestmentAgent }) {
  const [values, setValues] = useState<Record<Field, string>>({arv:'',acquisition:'',rehab:'',holding:'',selling:'',targetProfit:'',assignment:''});
  // Explicit zero is valid; an empty cost is unknown, not zero.
  const required = agent === 'wholesale' ? fields : fields.slice(0, 5);
  const ready = required.every(([key]) => values[key].trim() !== '');
  const result = ready ? calculateInvestment({arv:+values.arv,acquisition:+values.acquisition,rehab:+values.rehab,holding:+values.holding,selling:+values.selling,targetProfit:agent==='wholesale'?+values.targetProfit:0,assignment:agent==='wholesale'?+values.assignment:0}) : null;
  return <details className="rounded-2xl border border-border bg-card p-5">
    <summary className="cursor-pointer font-semibold">{agent === 'wholesale' ? 'Assignment underwriting' : 'Flip underwriting'}</summary>
    <p className="mt-3 text-xs leading-relaxed text-muted-foreground">Enter verified figures or explicit assumptions in USD. Use 0 only for costs you expect not to incur.</p>
    <div className="mt-3 space-y-3">{required.map(([key,label]) => <label key={key} className="block text-xs font-medium">{label}<input type="number" min={0} max={1000000000} step="any" inputMode="decimal" placeholder="USD" className="mt-1 w-full rounded-lg border border-border bg-background p-2 text-sm" value={values[key]} onChange={e=>setValues(v=>({...v,[key]:e.target.value}))}/></label>)}</div>
    {ready && !result && <p role="alert" className="mt-3 text-xs text-red-500">Enter valid nonnegative amounts and a positive ARV.</p>}
    {result && <dl className="mt-4 space-y-2 border-t border-border pt-4 text-sm">
      {agent==='wholesale' ? <>
        <div className="flex justify-between gap-2"><dt>Buyer maximum purchase</dt><dd>{currency(result.buyerMax)}</dd></div>
        <div className="flex justify-between gap-2 font-semibold"><dt>Maximum contract offer</dt><dd>{currency(result.maxContract)}</dd></div>
        <div className="flex justify-between gap-2"><dt>Potential assignment spread</dt><dd>{currency(result.potentialAssignment)}</dd></div>
        {result.maxContract < 0 && <p className="text-xs text-red-500">No feasible positive offer under these assumptions.</p>}
      </> : <>
        <div className="flex justify-between gap-2"><dt>Total project cost</dt><dd>{currency(result.projectCost)}</dd></div>
        <div className="flex justify-between gap-2 font-semibold"><dt>Estimated profit</dt><dd>{currency(result.net)}</dd></div>
        <div className="flex justify-between gap-2"><dt>ROI on total cost</dt><dd>{result.roi===null?'N/A':`${result.roi.toFixed(1)}%`}</dd></div>
        <div className="flex justify-between gap-2"><dt>ARV −10%</dt><dd>{currency(result.downside)}</dd></div>
        <div className="flex justify-between gap-2"><dt>ARV +10%</dt><dd>{currency(result.upside)}</dd></div>
      </>}
    </dl>}
    <p className="mt-3 text-xs text-muted-foreground">Sensitivity holds costs constant. Pre-tax estimates, not appraisals or offers.</p>
  </details>;
}
