import { X } from 'lucide-react';
import { IconButton } from '@/components/app/icon-button';
import { Collapse } from '@/components/motion/Collapse';
import { RollingNumber } from '@/components/motion/RollingNumber';
import { Button } from '@/components/ui/button';
import { t } from '@/i18n/zh';

/** 多选操作条：选中条目后从搜索栏下方展开 */
export function SelectionBar({
  count,
  onKeep,
  onMove,
  onClose,
  onRemove,
  onCancel,
}: {
  count: number;
  onKeep(): void;
  onMove(e: React.MouseEvent): void;
  onClose(): void;
  onRemove(): void;
  onCancel(): void;
}) {
  return (
    <Collapse show={count > 0} className="px-2 pt-1.5">
      <div className="flex items-center gap-0.5 rounded-lg border border-info/25 bg-selection py-0.5 pr-0.5 pl-2.5 text-xs">
        <span className="flex flex-1 items-center gap-1 font-medium">
          {t.selectedParts[0]}
          <RollingNumber value={count} />
          {t.selectedParts[1]}
        </span>
        <Button variant="ghost" size="xs" onClick={onKeep}>
          {t.keep}
        </Button>
        <Button variant="ghost" size="xs" onClick={onMove}>
          {t.moveTo}
        </Button>
        <Button variant="ghost" size="xs" onClick={onClose}>
          {t.close}
        </Button>
        <Button variant="ghost" size="xs" className="text-destructive hover:bg-destructive/10 hover:text-destructive" onClick={onRemove}>
          {t.remove}
        </Button>
        <IconButton label={t.cancel} onClick={onCancel}>
          <X />
        </IconButton>
      </div>
    </Collapse>
  );
}
