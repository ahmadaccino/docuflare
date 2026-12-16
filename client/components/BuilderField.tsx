import { useRef } from 'react';
import type { FieldArea, TemplateField } from '@shared/types';

interface BuilderFieldProps {
  field: TemplateField;
  area: FieldArea;
  color: string;
  selected: boolean;
  onSelect: () => void;
  onChange: (area: FieldArea) => void;
}

interface DragState {
  mode: 'move' | 'resize';
  startX: number;
  startY: number;
  startArea: FieldArea;
  rect: DOMRect;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export function BuilderField({ field, area, color, selected, onSelect, onChange }: BuilderFieldProps) {
  const dragRef = useRef<DragState | null>(null);

  const handlePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    event.preventDefault();
    event.stopPropagation();
    onSelect();
    const overlay = event.currentTarget.parentElement;
    if (!overlay) return;
    const target = event.target as HTMLElement;
    const mode = target.closest('[data-resize-handle]') ? 'resize' : 'move';
    event.currentTarget.setPointerCapture(event.pointerId);
    dragRef.current = {
      mode,
      startX: event.clientX,
      startY: event.clientY,
      startArea: { ...area },
      rect: overlay.getBoundingClientRect(),
    };
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    event.preventDefault();
    const dx = (event.clientX - drag.startX) / drag.rect.width;
    const dy = (event.clientY - drag.startY) / drag.rect.height;
    const start = drag.startArea;
    if (drag.mode === 'move') {
      onChange({
        ...start,
        x: clamp(start.x + dx, 0, 1 - start.w),
        y: clamp(start.y + dy, 0, 1 - start.h),
      });
    } else {
      onChange({
        ...start,
        w: clamp(start.w + dx, 0.012, 1 - start.x),
        h: clamp(start.h + dy, 0.012, 1 - start.y),
      });
    }
  };

  const endDrag = (event: React.PointerEvent<HTMLDivElement>) => {
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  return (
    <div
      className={`builder-field${selected ? ' is-selected' : ''}`}
      style={{
        left: `${area.x * 100}%`,
        top: `${area.y * 100}%`,
        width: `${area.w * 100}%`,
        height: `${area.h * 100}%`,
        ['--field-color' as string]: color,
      }}
      role="button"
      tabIndex={0}
      aria-label={`${field.name || field.type} field`}
      aria-pressed={selected}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onSelect();
        }
      }}
    >
      <span className="builder-field-tag">
        {field.name.trim() || field.type} · {field.required ? 'Required' : 'Optional'}
      </span>
      <span className="builder-field-glyph" aria-hidden="true">
        {field.type === 'signature' ? 'Sign' : field.type === 'initials' ? 'Init.' : field.type === 'text' ? 'Text' : field.type === 'date' ? 'Date' : '✓'}
      </span>
      <span className="resize-handle" data-resize-handle="true" aria-hidden="true" />
    </div>
  );
}
