import { useEffect, useId, useRef, useState } from 'react';

export interface AddGlyphDialogProps {
  open: boolean;
  onClose: () => void;
  onSubmit: (input: {
    char: string;
    nameAr: string;
    unicode: number | null;
    advanceWidth: number;
  }) => void;
}

function useModalDialog(open: boolean, onClose: () => void) {
  const ref = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;

    if (open && !dialog.open) {
      dialog.showModal();
    } else if (!open && dialog.open) {
      dialog.close();
    }
  }, [open]);

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };

    dialog.addEventListener('close', handleClose);

    // Fallback for browsers without native closedby="any"
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      let pressedOutside = false;
      const isOutside = (e: PointerEvent) => {
        const r = dialog.getBoundingClientRect();
        return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
      };
      const onPointerDown = (e: PointerEvent) => {
        pressedOutside = isOutside(e);
      };
      const onPointerUp = (e: PointerEvent) => {
        if (pressedOutside && isOutside(e)) {
          dialog.close();
        }
      };
      dialog.addEventListener('pointerdown', onPointerDown);
      dialog.addEventListener('pointerup', onPointerUp);
      return () => {
        dialog.removeEventListener('close', handleClose);
        dialog.removeEventListener('pointerdown', onPointerDown);
        dialog.removeEventListener('pointerup', onPointerUp);
      };
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
    };
  }, [onClose]);

  return ref;
}

export function AddGlyphDialog({ open, onClose, onSubmit }: AddGlyphDialogProps) {
  const dialogRef = useModalDialog(open, onClose);
  const titleId = useId();
  const charId = useId();
  const nameId = useId();
  const unicodeId = useId();
  const widthId = useId();

  const [charVal, setCharVal] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [unicodeHex, setUnicodeHex] = useState('');
  const [advanceWidth, setAdvanceWidth] = useState('700');
  const [errorAr, setErrorAr] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setCharVal('');
      setNameAr('');
      setUnicodeHex('');
      setAdvanceWidth('700');
      setErrorAr(null);
    }
  }, [open]);

  const handleCharChange = (val: string) => {
    setCharVal(val);
    setErrorAr(null);
    const trimmed = val.trim();
    if (trimmed.length === 1 && !unicodeHex) {
      setUnicodeHex(trimmed.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0'));
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanChar = charVal.trim();
    const cleanName = nameAr.trim();
    if (!cleanChar && !cleanName) {
      setErrorAr('يرجى إدخال الحرف أو الاسم بالعربية.');
      return;
    }

    let parsedUnicode: number | null = null;
    const cleanHex = unicodeHex.trim().replace(/^U\+/i, '').replace(/^0x/i, '');
    if (cleanHex.length > 0) {
      const num = Number.parseInt(cleanHex, 16);
      if (!Number.isFinite(num) || num <= 0 || num > 0x10ffff) {
        setErrorAr('قيمة الترميز الموحد غير صالحة (مثال: 067E).');
        return;
      }
      parsedUnicode = num;
    } else if (cleanChar.length === 1) {
      parsedUnicode = cleanChar.charCodeAt(0);
    }

    const parsedWidth = Number.parseInt(advanceWidth, 10);
    if (!Number.isFinite(parsedWidth) || parsedWidth < 100 || parsedWidth > 4000) {
      setErrorAr('عرض التقدم يجب أن يكون بين ١٠٠ و ٤٠٠٠ وحدة.');
      return;
    }

    onSubmit({
      char: cleanChar || '□',
      nameAr: cleanName || `محرف (${cleanChar})`,
      unicode: parsedUnicode,
      advanceWidth: parsedWidth,
    });
    onClose();
  };

  return (
    <dialog
      ref={dialogRef}
      className="studio-dialog"
      aria-labelledby={titleId}
      data-testid="add-glyph-dialog"
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="dialog-header">
        <h1 id={titleId} className="dialog-title">
          إضافة حرف أو تركيب مخصص
        </h1>
        <button
          type="button"
          className="btn btn-sm"
          onClick={onClose}
          aria-label="إغلاق النافذة"
        >
          ✕
        </button>
      </div>
      <form onSubmit={handleSubmit}>
        <div className="dialog-body">
          <div className="field-grid">
            <div className="field-stack">
              <label htmlFor={charId} className="field-label">
                الحرف أو التركيب
              </label>
              <input
                id={charId}
                type="text"
                className="studio-input"
                placeholder="مثال: پ أو لله"
                value={charVal}
                onChange={(e) => handleCharChange(e.target.value)}
                autoFocus
                data-testid="custom-glyph-char-input"
              />
            </div>
            <div className="field-stack">
              <label htmlFor={nameId} className="field-label">
                الاسم بالعربية
              </label>
              <input
                id={nameId}
                type="text"
                className="studio-input"
                placeholder="مثال: لفظ الجلالة"
                value={nameAr}
                onChange={(e) => {
                  setNameAr(e.target.value);
                  setErrorAr(null);
                }}
                data-testid="custom-glyph-name-input"
              />
            </div>
          </div>

          <div className="field-grid">
            <div className="field-stack">
              <label htmlFor={unicodeId} className="field-label">
                الترميز الموحد (اختياري)
              </label>
              <input
                id={unicodeId}
                type="text"
                className="studio-input mono-ltr"
                placeholder="067E"
                value={unicodeHex}
                onChange={(e) => {
                  setUnicodeHex(e.target.value);
                  setErrorAr(null);
                }}
                data-testid="custom-glyph-unicode-input"
              />
            </div>
            <div className="field-stack">
              <label htmlFor={widthId} className="field-label">
                عرض المحرف (UPM)
              </label>
              <input
                id={widthId}
                type="number"
                min={100}
                max={4000}
                step={20}
                className="studio-input mono-ltr"
                value={advanceWidth}
                onChange={(e) => {
                  setAdvanceWidth(e.target.value);
                  setErrorAr(null);
                }}
                data-testid="custom-glyph-width-input"
              />
            </div>
          </div>

          {errorAr ? (
            <p role="alert" style={{ margin: 0, color: '#f4a497', fontSize: 12 }}>
              {errorAr}
            </p>
          ) : null}
        </div>
        <div className="dialog-footer">
          <button type="button" className="btn btn-surface" onClick={onClose}>
            إلغاء
          </button>
          <button type="submit" className="btn btn-primary" data-testid="confirm-add-glyph-btn">
            إضافة المحرف
          </button>
        </div>
      </form>
    </dialog>
  );
}

export interface ConfirmNewProjectDialogProps {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export function ConfirmNewProjectDialog({ open, onClose, onConfirm }: ConfirmNewProjectDialogProps) {
  const dialogRef = useModalDialog(open, onClose);
  const titleId = useId();

  return (
    <dialog
      ref={dialogRef}
      className="studio-dialog"
      aria-labelledby={titleId}
      data-testid="confirm-new-project-dialog"
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      <div className="dialog-header">
        <h1 id={titleId} className="dialog-title">
          إنشاء مشروع جديد
        </h1>
        <button
          type="button"
          className="btn btn-sm"
          onClick={onClose}
          aria-label="إغلاق النافذة"
        >
          ✕
        </button>
      </div>
      <div className="dialog-body">
        <p style={{ margin: 0 }}>
          سيؤدي إنشاء مشروع جديد إلى مسح الرسومات والمسارات الحالية من مساحة العمل. يُنصح بحفظ
          المشروع أولاً بصيغة <span className="mono-ltr">.aqy</span>.
        </p>
      </div>
      <div className="dialog-footer">
        <button type="button" className="btn btn-surface" onClick={onClose} autoFocus>
          إلغاء
        </button>
        <button
          type="button"
          className="btn btn-danger"
          data-testid="confirm-new-project-btn"
          onClick={() => {
            onConfirm();
            onClose();
          }}
        >
          بدء مشروع جديد
        </button>
      </div>
    </dialog>
  );
}
