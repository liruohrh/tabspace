import type { ReactNode } from 'react';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { cn } from '@/lib/utils';

/** 设置项的一行：左边名称和说明，右边控件 */
export function SettingRow({ label, hint, children, className }: { label: ReactNode; hint?: ReactNode; children?: ReactNode; className?: string }) {
  return (
    <div className={cn('flex items-start justify-between gap-6 py-3 first:pt-0 last:pb-0', className)}>
      <div className="min-w-0">
        <div className="text-[13px] font-medium">{label}</div>
        {hint && <div className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{hint}</div>}
      </div>
      {children && <div className="flex shrink-0 items-center gap-3">{children}</div>}
    </div>
  );
}

const UNSET = '__unset__';

/** 下拉选择。值为空字符串的选项表示“未设置”（首次询问型设置）；第三个元素是可选的悬停说明 */
export function ChoiceSelect<T extends string>({
  value,
  options,
  onChange,
  className,
}: {
  value: T | undefined;
  options: [T | '', string, string?][];
  onChange(v: T | undefined): void;
  className?: string;
}) {
  return (
    <Select value={value ?? UNSET} onValueChange={(v) => onChange(v === UNSET ? undefined : (v as T))}>
      <SelectTrigger size="sm" className={cn('min-w-36 text-[13px]', className)}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent position="popper" align="end">
        <SelectGroup>
          {options.map(([v, l, tip]) => (
            <SelectItem key={v || UNSET} value={v || UNSET} className="text-[13px]" data-tip={tip}>
              {l}
            </SelectItem>
          ))}
        </SelectGroup>
      </SelectContent>
    </Select>
  );
}

/** 非负整数输入 + 单位（默认最小 1；min=0 时 0 表示关闭） */
export function NumberField({ value, onChange, suffix, min = 1 }: { value: number; onChange(v: number): void; suffix: string; min?: number }) {
  return (
    <span className="inline-flex items-center gap-1.5 text-[13px] text-muted-foreground">
      <Input
        type="number"
        min={min}
        value={value}
        onChange={(e) => {
          const n = Number(e.target.value);
          onChange(Math.max(min, Number.isFinite(n) ? Math.round(n) : min));
        }}
        className="h-7 w-16 text-right tabular-nums text-foreground"
      />
      {suffix}
    </span>
  );
}
