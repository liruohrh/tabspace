import { motion } from 'motion/react';
import { createContext, type ReactNode, useContext, useMemo, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { t, useLanguage } from '@/i18n';
import { spring } from '../motion/springs';

/**
 * 命令式的对话框服务：choose（多选一卡片）、form（几个输入框）、confirm（确认）。
 * 用 Promise 返回结果，取消时返回 null / false。
 */
type Field = { key: string; label: string; initial?: string; placeholder?: string; maxLength?: number };
type Choice = { value: string; label: string; desc: string; tip?: string };

type Req =
  | { kind: 'choice'; title: string; note?: string; options: Choice[]; resolve: (v: string | null) => void }
  | { kind: 'form'; title: string; fields: Field[]; resolve: (v: Record<string, string> | null) => void }
  | { kind: 'confirm'; title: string; danger?: boolean; note?: string; resolve: (v: boolean) => void };

export interface Dialogs {
  choose(title: string, options: Choice[], note?: string): Promise<string | null>;
  form(title: string, fields: Field[]): Promise<Record<string, string> | null>;
  confirm(title: string, danger?: boolean, note?: string): Promise<boolean>;
}

const Ctx = createContext<Dialogs | null>(null);
export const useDialogs = () => useContext(Ctx)!;

export function DialogHost({ children }: { children: ReactNode }) {
  useLanguage();
  const [req, setReq] = useState<Req | null>(null);
  // 关闭时保留最后一次的内容，好让退场动画显示的还是它
  const [last, setLast] = useState<Req | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});

  const api: Dialogs = useMemo(() => {
    const open = (r: Req) => {
      setReq(r);
      setLast(r);
    };
    return {
      choose: (title, options, note) => new Promise((resolve) => open({ kind: 'choice', title, options, note, resolve })),
      form: (title, fields) =>
        new Promise((resolve) => {
          setValues(Object.fromEntries(fields.map((f) => [f.key, f.initial ?? ''])));
          open({ kind: 'form', title, fields, resolve });
        }),
      confirm: (title, danger, note) => new Promise((resolve) => open({ kind: 'confirm', title, danger, note, resolve })),
    };
  }, []);

  const close = (v: unknown) => {
    if (!req) return;
    (req.resolve as (x: unknown) => void)(v);
    setReq(null);
  };
  const cancelValue = req?.kind === 'confirm' ? false : null;
  const r = req ?? last;

  return (
    <Ctx.Provider value={api}>
      {children}
      <Dialog open={!!req} onOpenChange={(o) => !o && close(cancelValue)}>
        {/* 默认带右上角关闭按钮（X）：取消时返回 null / false；Esc、点外部同样取消 */}
        <DialogContent className="gap-3 sm:max-w-sm" aria-describedby={undefined}>
          <DialogHeader>
            <DialogTitle className="leading-snug">{r?.title}</DialogTitle>
          </DialogHeader>
          {r?.kind === 'confirm' && r.note && <DialogDescription className="text-xs leading-relaxed">{r.note}</DialogDescription>}
          {r?.kind === 'choice' && (
            <div className="flex flex-col gap-2">
              {r.options.map((o, i) => (
                <motion.button
                  key={o.value}
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ ...spring.soft, delay: 0.04 + i * 0.045 }}
                  whileTap={{ scale: 0.985 }}
                  className="group rounded-xl border bg-card p-3 text-left transition-colors outline-none hover:border-primary/60 hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50"
                  data-tip={o.tip}
                  onClick={() => close(o.value)}
                >
                  <div className="text-[13px] font-medium group-hover:text-accent-foreground">{o.label}</div>
                  <div className="mt-0.5 text-xs text-muted-foreground">{o.desc}</div>
                </motion.button>
              ))}
              {r.note && <DialogDescription className="mt-1 text-xs">{r.note}</DialogDescription>}
            </div>
          )}
          {r?.kind === 'form' && (
            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                close(values);
              }}
            >
              {r.fields.map((f, i) => (
                <div key={f.key} className="flex flex-col gap-1.5">
                  <Label htmlFor={`dlg-${f.key}`} className="text-xs font-normal text-muted-foreground">
                    {f.label}
                  </Label>
                  <Input
                    id={`dlg-${f.key}`}
                    autoFocus={i === 0}
                    maxLength={f.maxLength}
                    placeholder={f.placeholder}
                    value={values[f.key] ?? ''}
                    onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                  />
                </div>
              ))}
              <DialogFooter className="mt-1">
                <Button type="button" variant="outline" onClick={() => close(null)}>
                  {t.cancel}
                </Button>
                <Button type="submit">{t.ok}</Button>
              </DialogFooter>
            </form>
          )}
          {r?.kind === 'confirm' && (
            <DialogFooter className="mt-1">
              <Button variant="outline" onClick={() => close(false)}>
                {t.cancel}
              </Button>
              <Button variant={r.danger ? 'destructive' : 'default'} onClick={() => close(true)} autoFocus>
                {t.ok}
              </Button>
            </DialogFooter>
          )}
        </DialogContent>
      </Dialog>
    </Ctx.Provider>
  );
}
