import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { Entry } from '@/core/model';
import { t } from '@/i18n/zh';

export interface EntrySaveInput {
  entry: Entry;
  title: string;
  url: string;
}

interface Props {
  entry: Entry;
  onClose(): void;
  onSave(input: EntrySaveInput): Promise<boolean>;
}

/**
 * 条目编辑对话框：只改标题和网址。
 * 移动条目改用右键「移动…」或拖拽；这里不包含位置 UI。
 */
export function EntryEditorDialog({ entry, onClose, onSave }: Props) {
  const uid = useId();
  const [title, setTitle] = useState(entry.title);
  const [url, setUrl] = useState(entry.url);
  const [err, setErr] = useState('');
  const [saving, setSaving] = useState(false);

  const submit = async () => {
    if (saving) return;
    const u = url.trim();
    if (!u) {
      setErr(t.entryEditorUrlRequired);
      return;
    }
    setSaving(true);
    try {
      const ok = await onSave({ entry, title: title.trim(), url: u });
      if (ok) onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[calc(100vh_-_2rem)] gap-3.5 overflow-y-auto sm:max-w-lg" aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t.editEntryTitle}</DialogTitle>
        </DialogHeader>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${uid}-title`} className="text-xs font-normal text-muted-foreground">
              {t.entryEditorTitleLabel}
            </Label>
            <Input
              id={`${uid}-title`}
              autoFocus
              aria-label={t.entryEditorTitleLabel}
              placeholder={t.entryEditorTitleLabel}
              value={title}
              onChange={(e) => {
                setTitle(e.target.value);
                setErr('');
              }}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <Label htmlFor={`${uid}-url`} className="text-xs font-normal text-muted-foreground">
              {t.entryEditorUrlLabel}
            </Label>
            <Input
              id={`${uid}-url`}
              aria-label={t.entryEditorUrlLabel}
              placeholder={t.entryEditorUrlPlaceholder}
              aria-invalid={!!err || undefined}
              value={url}
              inputMode="url"
              autoComplete="off"
              spellCheck={false}
              onChange={(e) => {
                setUrl(e.target.value);
                setErr('');
              }}
            />
          </div>

          {err && (
            <div role="alert" className="-mt-1 text-xs text-destructive">
              {err}
            </div>
          )}

          <DialogFooter className="mt-1">
            <Button type="button" variant="outline" onClick={onClose} disabled={saving}>
              {t.cancel}
            </Button>
            <Button type="submit" disabled={saving}>
              {t.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
