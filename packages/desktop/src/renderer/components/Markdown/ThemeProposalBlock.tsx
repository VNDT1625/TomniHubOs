import React from 'react';
import { Button } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { parseUiTheme } from '@/common/ui/themeProposal';
import {
  getEditableActiveTheme,
  saveUiTheme,
  undoUiTheme,
  type ThemeUndo,
} from '@/renderer/utils/theme/themeProposalActions';

export default function ThemeProposalBlock({ source, streaming = false }: { source: string; streaming?: boolean }) {
  const { i18n } = useTranslation();
  const vi = i18n?.language?.startsWith('vi');
  const l = (en: string, vn: string) => (vi ? vn : en);
  const [preview, setPreview] = React.useState(false);
  const [draft, setDraft] = React.useState<string>();
  const [editing, setEditing] = React.useState(false);
  const [target, setTarget] = React.useState<ReturnType<typeof getEditableActiveTheme>>();
  const [busy, setBusy] = React.useState(false);
  const [status, setStatus] = React.useState('');
  const [undo, setUndo] = React.useState<ThemeUndo>();
  const result = React.useMemo(() => {
    try {
      return { value: parseUiTheme(draft ?? source) };
    } catch {
      return { value: undefined };
    }
  }, [source, draft]);
  const p = result.value;
  if (streaming) return <p role='status'>{l('Preparing theme proposal…', 'Đang chuẩn bị chủ đề…')}</p>;
  if (!p && !editing)
    return (
      <p role='alert'>
        {l('Invalid theme proposal. No changes applied.', 'Đề xuất chủ đề không hợp lệ. Chưa áp dụng thay đổi.')}
      </p>
    );
  const colors = p?.palette;
  const apply = async (overwrite = false) => {
    if (!p || (overwrite && !target)) return;
    setBusy(true);
    setStatus('');
    try {
      setUndo(await saveUiTheme(p, overwrite && target ? { id: target.id, expectedCss: target.css } : undefined));
      setStatus(l('Theme saved and applied.', 'Đã lưu và áp dụng chủ đề.'));
    } catch {
      setStatus(l('Could not apply theme. Check saved settings.', 'Không thể áp dụng. Hãy kiểm tra cài đặt đã lưu.'));
    } finally {
      setBusy(false);
    }
  };
  const rollback = async () => {
    if (!undo) return;
    setBusy(true);
    try {
      await undoUiTheme(undo);
      setUndo(undefined);
      setStatus(l('Previous theme restored.', 'Đã khôi phục chủ đề trước.'));
    } catch {
      setStatus(l('Unable to restore: theme may have changed.', 'Không thể khôi phục: chủ đề có thể đã thay đổi.'));
    } finally {
      setBusy(false);
    }
  };
  const sample: React.CSSProperties = {
    background: colors?.background ?? 'var(--g-inner, var(--color-bg-2))',
    color: colors?.text ?? 'var(--g-text, var(--color-text-1))',
    fontFamily: p?.font === 'system' ? 'system-ui' : p?.font,
    fontSize: p?.fontSize ?? 13,
    padding: p?.padding ?? 12,
    borderRadius: p?.radius ?? 8,
    border: '1px solid ' + (colors?.border ?? 'var(--color-border-2)'),
    display: 'flex',
    flexDirection: 'column',
    gap: 10,
    minWidth: 0,
    overflowWrap: 'anywhere',
  };
  return (
    <section
      data-testid='theme-proposal'
      style={{ border: '1px solid var(--color-border-2)', borderRadius: 12, padding: 14, marginBlock: 10 }}
    >
      <strong>{p?.name ?? l('Edit theme proposal', 'Sửa đề xuất theme')}</strong>
      <p>
        {l(
          'Preview a sample, then save a new theme or update the active custom theme. Previous versions are retained.',
          'Xem mẫu rồi lưu bản mới hoặc cập nhật chủ đề tự tạo đang dùng. Phiên bản cũ được lưu lại.'
        )}
      </p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10 }}>
        {Object.entries(p ?? {})
          .filter(([k]) => !['version', 'name', 'palette'].includes(k))
          .map(([k, v]) => (
            <span key={k}>
              {k}: {String(v)}
            </span>
          ))}
      </div>
      {editing && (
        <div className='space-y-8px'>
          <textarea
            aria-label={l('Theme proposal JSON', 'Cấu hình theme JSON')}
            value={draft ?? source}
            rows={8}
            className='w-full'
            onChange={(e) => {
              setDraft(e.target.value);
              setPreview(false);
            }}
          />
          {!p && (
            <p role='alert'>
              {l(
                'Invalid proposal; correct the values before applying.',
                'Đề xuất chưa hợp lệ; sửa giá trị trước khi áp dụng.'
              )}
            </p>
          )}
          <Button size='small' disabled={!p} onClick={() => setEditing(false)}>
            {l('Finish editing', 'Xong')}
          </Button>
          <Button
            size='small'
            onClick={() => {
              setDraft(undefined);
              setEditing(false);
              setPreview(false);
            }}
          >
            {l('Discard edits', 'Hủy chỉnh sửa')}
          </Button>
        </div>
      )}
      {preview && p && (
        <div data-testid='theme-sample' style={sample}>
          <strong>{l('Appearance sample', 'Mẫu giao diện')}</strong>
          <div
            style={{
              background: colors?.surface ?? 'transparent',
              border: '1px solid ' + (colors?.border ?? 'var(--color-border-2)'),
              padding: p?.padding ?? 10,
              borderRadius: p?.radius ?? 8,
            }}
          >
            <span>{l('Settings', 'Cài đặt')}</span>
            <p style={{ color: colors?.muted ?? 'inherit', fontSize: p?.chatFontSize ?? 14 }}>
              {l('Example chat text and settings content.', 'Ví dụ nội dung trò chuyện và tùy chọn.')}
            </p>
            <span
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                background: colors?.accent ?? 'var(--color-fill-2)',
                color: colors?.accentText ?? 'inherit',
                minHeight: p?.rowHeight ?? 34,
                paddingInline: p?.padding ?? 10,
                borderRadius: p?.radius ?? 8,
              }}
            >
              {l('Primary action', 'Thao tác chính')}
            </span>
          </div>
        </div>
      )}
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginTop: 12 }}>
        <Button
          size='small'
          disabled={busy || !p || editing}
          onClick={() => {
            setTarget(getEditableActiveTheme());
            setPreview((v) => !v);
          }}
        >
          {preview ? l('Hide sample', 'Ẩn mẫu') : l('Preview sample', 'Xem trước mẫu')}
        </Button>
        <Button
          size='small'
          type='primary'
          disabled={!p || !preview || editing || busy || !!undo}
          loading={busy}
          onClick={() => void apply()}
        >
          {l('Save & apply', 'Lưu và áp dụng')}
        </Button>
        <Button
          size='small'
          disabled={busy || !!undo}
          onClick={() => {
            setEditing((v) => !v);
            setPreview(false);
          }}
        >
          {l('Edit proposal', 'Chỉnh sửa đề xuất')}
        </Button>
        {target && (
          <Button size='small' disabled={!p || !preview || editing || busy || !!undo} onClick={() => void apply(true)}>
            {l('Update', 'Lưu đè')} {target.name}
          </Button>
        )}
        {undo && (
          <Button size='small' disabled={busy} onClick={() => void rollback()}>
            {l('Undo', 'Hoàn tác')}
          </Button>
        )}
      </div>
      {status && <p role='status'>{status}</p>}
    </section>
  );
}
