import { createContext, type ReactNode, useContext, useMemo, useRef, useState } from 'react';
import { t } from '../i18n/zh';
import { Button, Dialog, cn } from './primitives';

type Field = { key: string; label: string; initial?: string; placeholder?: string; maxLength?: number };

type Req =
  | { kind: 'choice'; title: string; note?: string; options: { value: string; label: string; desc: string }[]; resolve: (v: string | null) => void }
  | { kind: 'form'; title: string; fields: Field[]; resolve: (v: Record<string, string> | null) => void }
  | { kind: 'confirm'; title: string; danger?: boolean; resolve: (v: boolean) => void };

interface Api {
  choose(title: string, options: { value: string; label: string; desc: string }[], note?: string): Promise<string | null>;
  form(title: string, fields: Field[]): Promise<Record<string, string> | null>;
  confirm(title: string, danger?: boolean): Promise<boolean>;
}

const Ctx = createContext<Api | null>(null);
export const useDialogs = () => useContext(Ctx)!;

export function DialogHost({ children }: { children: ReactNode }) {
  const [req, setReq] = useState<Req | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const busy = useRef(false);

  const api: Api = useMemo(
    () => ({
      choose: (title, options, note) =>
        new Promise((resolve) => setReq({ kind: 'choice', title, options, note, resolve: resolve as (v: string | null) => void })),
      form: (title, fields) =>
        new Promise((resolve) => {
          setValues(Object.fromEntries(fields.map((f) => [f.key, f.initial ?? ''])));
          setReq({ kind: 'form', title, fields, resolve });
        }),
      confirm: (title, danger) => new Promise((resolve) => setReq({ kind: 'confirm', title, danger, resolve })),
    }),
    [],
  );

  const close = (v: unknown) => {
    if (!req || busy.current) return;
    (req.resolve as (x: unknown) => void)(v);
    setReq(null);
  };

  return (
    <Ctx.Provider value={api}>
      {children}
      <Dialog open={!!req} onClose={() => close(req?.kind === 'confirm' ? false : null)} title={req?.title}>
        {req?.kind === 'choice' && (
          <div className="flex flex-col gap-2">
            {req.options.map((o) => (
              <button
                key={o.value}
                className="rounded-lg border border-zinc-200 p-3 text-left hover:border-indigo-400 hover:bg-indigo-50 dark:border-zinc-700 dark:hover:bg-indigo-950/40"
                onClick={() => close(o.value)}
              >
                <div className="text-[13px] font-medium">{o.label}</div>
                <div className="mt-0.5 text-xs text-zinc-500">{o.desc}</div>
              </button>
            ))}
            {req.note && <div className="mt-1 text-xs text-zinc-400">{req.note}</div>}
          </div>
        )}
        {req?.kind === 'form' && (
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              close(values);
            }}
          >
            {req.fields.map((f, i) => (
              <label key={f.key} className="flex flex-col gap-1 text-xs text-zinc-500">
                {f.label}
                <input
                  autoFocus={i === 0}
                  maxLength={f.maxLength}
                  placeholder={f.placeholder}
                  value={values[f.key] ?? ''}
                  onChange={(e) => setValues((v) => ({ ...v, [f.key]: e.target.value }))}
                  className="rounded-md border border-zinc-300 bg-transparent px-2 py-1.5 text-[13px] text-zinc-900 outline-none focus:border-indigo-500 dark:border-zinc-600 dark:text-zinc-100"
                />
              </label>
            ))}
            <div className="flex justify-end gap-2">
              <Button type="button" onClick={() => close(null)}>
                {t.cancel}
              </Button>
              <Button type="submit" variant="primary">
                {t.ok}
              </Button>
            </div>
          </form>
        )}
        {req?.kind === 'confirm' && (
          <div className="flex justify-end gap-2">
            <Button onClick={() => close(false)}>{t.cancel}</Button>
            <Button variant={req.danger ? 'danger' : 'primary'} onClick={() => close(true)} autoFocus>
              {t.ok}
            </Button>
          </div>
        )}
      </Dialog>
    </Ctx.Provider>
  );
}

// ---- Toast ----

export interface Toast {
  id: number;
  text: ReactNode;
  actions?: { label: string; onClick: () => void }[];
  ttl?: number;
}

export function Toasts({ toasts, dismiss }: { toasts: Toast[]; dismiss: (id: number) => void }) {
  return (
    <div className="pointer-events-none absolute inset-x-2 bottom-3 z-40 flex flex-col gap-2">
      {toasts.map((x) => (
        <div
          key={x.id}
          className={cn(
            'pointer-events-auto flex items-center gap-2 rounded-lg bg-zinc-900 px-3 py-2 text-[13px] text-white shadow-lg dark:bg-zinc-100 dark:text-zinc-900',
          )}
        >
          <span className="flex-1">{x.text}</span>
          {x.actions?.map((a) => (
            <button
              key={a.label}
              className="font-semibold text-indigo-300 hover:underline dark:text-indigo-700"
              onClick={() => {
                a.onClick();
                dismiss(x.id);
              }}
            >
              {a.label}
            </button>
          ))}
          <button className="opacity-60 hover:opacity-100" onClick={() => dismiss(x.id)} aria-label="关闭">
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
