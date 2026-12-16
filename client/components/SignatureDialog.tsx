import { useCallback, useEffect, useRef, useState } from 'react';

interface StrokePoint {
  x: number;
  y: number;
}

interface SignatureDialogProps {
  open: boolean;
  title: string;
  defaultTypedName?: string;
  onCancel: () => void;
  onApply: (dataUrl: string) => void;
}

const CANVAS_WIDTH = 520;
const CANVAS_HEIGHT = 180;

export function SignatureDialog({ open, title, defaultTypedName = '', onCancel, onApply }: SignatureDialogProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [mode, setMode] = useState<'draw' | 'type'>('draw');
  const [typed, setTyped] = useState(defaultTypedName);
  const [inkBounds, setInkBounds] = useState<{ minX: number; minY: number; maxX: number; maxY: number } | null>(null);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<StrokePoint | null>(null);
  const boundsRef = useRef<{ minX: number; minY: number; maxX: number; maxY: number } | null>(null);

  const resetCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    boundsRef.current = null;
    setInkBounds(null);
  }, []);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (open && !dialog.open) {
      setMode('draw');
      setTyped(defaultTypedName);
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open, defaultTypedName]);

  useEffect(() => {
    if (!open || mode !== 'draw') return;
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.strokeStyle = '#101828';
    ctx.lineWidth = 3.2;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    boundsRef.current = null;
    setInkBounds(null);
  }, [open, mode]);

  const pointFromEvent = (event: React.PointerEvent<HTMLCanvasElement>): StrokePoint => {
    const canvas = event.currentTarget;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((event.clientX - rect.left) / rect.width) * canvas.width,
      y: ((event.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const expandBounds = (point: StrokePoint) => {
    const current = boundsRef.current;
    if (!current) {
      boundsRef.current = { minX: point.x, minY: point.y, maxX: point.x, maxY: point.y };
    } else {
      current.minX = Math.min(current.minX, point.x);
      current.minY = Math.min(current.minY, point.y);
      current.maxX = Math.max(current.maxX, point.x);
      current.maxY = Math.max(current.maxY, point.y);
    }
    setInkBounds({ ...(boundsRef.current ?? { minX: 0, minY: 0, maxX: 0, maxY: 0 }) });
  };

  const handlePointerDown = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (mode !== 'draw') return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    event.preventDefault();
    canvas.setPointerCapture(event.pointerId);
    drawingRef.current = true;
    const point = pointFromEvent(event);
    lastPointRef.current = point;
    ctx.beginPath();
    ctx.arc(point.x, point.y, ctx.lineWidth / 2, 0, Math.PI * 2);
    ctx.fillStyle = '#101828';
    ctx.fill();
    expandBounds(point);
  };

  const handlePointerMove = (event: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || mode !== 'draw') return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const point = pointFromEvent(event);
    const last = lastPointRef.current ?? point;
    ctx.beginPath();
    ctx.moveTo(last.x, last.y);
    ctx.lineTo(point.x, point.y);
    ctx.stroke();
    lastPointRef.current = point;
    expandBounds(point);
  };

  const endStroke = (event: React.PointerEvent<HTMLCanvasElement>) => {
    drawingRef.current = false;
    lastPointRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  const renderTypedToPng = (text: string): string | null => {
    const scratch = document.createElement('canvas');
    scratch.width = 1100;
    scratch.height = 320;
    const ctx = scratch.getContext('2d');
    if (!ctx) return null;
    ctx.clearRect(0, 0, scratch.width, scratch.height);
    ctx.fillStyle = '#101828';
    ctx.textBaseline = 'middle';
    const fontFamily = '"Snell Roundhand", "Apple Chancery", "Segoe Script", "Brush Script MT", cursive';
    let fontSize = 150;
    ctx.font = `italic 600 ${fontSize}px ${fontFamily}`;
    while (ctx.measureText(text).width > scratch.width - 80 && fontSize > 40) {
      fontSize -= 8;
      ctx.font = `italic 600 ${fontSize}px ${fontFamily}`;
    }
    ctx.fillText(text, 40, scratch.height / 2 + 10);
    return trimCanvasToPng(scratch);
  };

  const trimCanvasToPng = (source: HTMLCanvasElement): string | null => {
    const ctx = source.getContext('2d');
    if (!ctx) return null;
    const data = ctx.getImageData(0, 0, source.width, source.height).data;
    let minX = source.width;
    let minY = source.height;
    let maxX = -1;
    let maxY = -1;
    for (let y = 0; y < source.height; y++) {
      for (let x = 0; x < source.width; x++) {
        const alpha = data[(y * source.width + x) * 4 + 3] ?? 0;
        if (alpha > 12) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    if (maxX < minX || maxY < minY) return null;
    const pad = 10;
    const cropX = Math.max(0, minX - pad);
    const cropY = Math.max(0, minY - pad);
    const cropW = Math.min(source.width - cropX, maxX - minX + 1 + pad * 2);
    const cropH = Math.min(source.height - cropY, maxY - minY + 1 + pad * 2);
    const out = document.createElement('canvas');
    out.width = cropW;
    out.height = cropH;
    const outCtx = out.getContext('2d');
    if (!outCtx) return null;
    outCtx.drawImage(source, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
    return out.toDataURL('image/png');
  };

  const canApply = mode === 'draw' ? inkBounds !== null : typed.trim().length > 0;

  const apply = () => {
    if (mode === 'type') {
      const png = renderTypedToPng(typed.trim());
      if (png) onApply(png);
      return;
    }
    const canvas = canvasRef.current;
    const bounds = boundsRef.current;
    if (!canvas || !bounds) return;
    const pad = 10;
    const cropX = Math.max(0, Math.floor(bounds.minX - pad));
    const cropY = Math.max(0, Math.floor(bounds.minY - pad));
    const cropW = Math.min(canvas.width - cropX, Math.ceil(bounds.maxX - bounds.minX + pad * 2));
    const cropH = Math.min(canvas.height - cropY, Math.ceil(bounds.maxY - bounds.minY + pad * 2));
    const out = document.createElement('canvas');
    out.width = cropW;
    out.height = cropH;
    const outCtx = out.getContext('2d');
    if (!outCtx) return;
    outCtx.drawImage(canvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
    onApply(out.toDataURL('image/png'));
  };

  return (
    <dialog
      ref={dialogRef}
      className="modal"
      aria-label={title}
      onCancel={(event) => {
        event.preventDefault();
        onCancel();
      }}
      onClick={(event) => {
        if (event.target === dialogRef.current) onCancel();
      }}
    >
      <div className="modal-card">
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="icon-btn" aria-label="Close dialog" onClick={onCancel}>
            ×
          </button>
        </div>

        <div className="segmented" role="group" aria-label="Signature method">
          <button
            type="button"
            className={`segmented-btn${mode === 'draw' ? ' is-active' : ''}`}
            aria-pressed={mode === 'draw'}
            onClick={() => setMode('draw')}
          >
            Draw
          </button>
          <button
            type="button"
            className={`segmented-btn${mode === 'type' ? ' is-active' : ''}`}
            aria-pressed={mode === 'type'}
            onClick={() => setMode('type')}
          >
            Type
          </button>
        </div>

        {mode === 'draw' ? (
          <>
            <p className="modal-hint">Draw your signature below using a mouse, trackpad, finger, or pen.</p>
            <canvas
              ref={canvasRef}
              className="signature-canvas"
              width={CANVAS_WIDTH}
              height={CANVAS_HEIGHT}
              aria-label="Signature drawing area"
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={endStroke}
              onPointerCancel={endStroke}
              onPointerLeave={(event) => {
                if (drawingRef.current) endStroke(event);
              }}
            />
            <div className="modal-toolbar">
              <button type="button" className="btn btn-ghost btn-sm" onClick={resetCanvas}>
                Clear
              </button>
              <span className="modal-hint">Signature is stored as a PNG image.</span>
            </div>
          </>
        ) : (
          <>
            <p className="modal-hint">Type your name — it will be rendered in a signature script.</p>
            <label className="field-label" htmlFor="typed-signature">
              Typed signature
            </label>
            <input
              id="typed-signature"
              className="input signature-typed-input"
              value={typed}
              maxLength={60}
              autoComplete="off"
              placeholder="Your name"
              onChange={(event) => setTyped(event.target.value)}
            />
            <div className="signature-preview" aria-hidden="true">
              {typed.trim() || 'Preview'}
            </div>
          </>
        )}

        <div className="modal-actions">
          <button type="button" className="btn btn-secondary" onClick={onCancel}>
            Cancel
          </button>
          <button type="button" className="btn btn-primary" disabled={!canApply} onClick={apply}>
            Apply signature
          </button>
        </div>
      </div>
    </dialog>
  );
}
