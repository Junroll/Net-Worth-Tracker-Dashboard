import { formatCurrency } from '../../lib/utils';

export function FundingSelect({ items, value, onChange, selling = false }) {
  const accounts = items.filter(item => !item.is_liability &&
    ['CASH_CHECKING', 'CASH_SAVINGS'].includes(item.category));
  return (
    <label className="block text-sm text-slate-300 mb-4">
      {selling ? 'Deposit proceeds into' : 'Funding source'}
      <select className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-900 p-3 text-white"
        value={value ?? ''} onChange={event => onChange(event.target.value)}>
        <option value="">External / Untracked</option>
        {accounts.map(item => (
          <option key={item.id} value={item.id}>{item.name} · {formatCurrency(item.current_value)}</option>
        ))}
      </select>
      {value && <span className="block mt-1 text-xs text-slate-400">
        {selling ? 'Proceeds will be deposited automatically.' : 'The purchase will be deducted automatically.'}
      </span>}
    </label>
  );
}
