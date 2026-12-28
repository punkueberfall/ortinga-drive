import { type LucideIcon } from 'lucide-react';
import { Switch } from '../Controls';

export function SwitchRow({
  icon: Icon,
  label,
  hint,
  checked,
  disabled = false,
  onChange,
}: {
  icon: LucideIcon;
  label: string;
  hint: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <div className="flex min-h-[54px] items-center justify-between gap-3 py-2">
      <span className="flex items-center gap-3 text-sm font-medium text-slate-100">
        <Icon className="h-5 w-5 shrink-0 text-slate-300" />
        <span>
          {label}
          <span className="block text-xs text-slate-400">{hint}</span>
        </span>
      </span>
      <Switch checked={checked} disabled={disabled} ariaLabel={label} onChange={onChange} />
    </div>
  );
}
