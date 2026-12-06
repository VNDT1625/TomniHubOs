import React from 'react';
import { Button } from '@arco-design/web-react';
import { useTranslation } from 'react-i18next';
import { UI_THEME_GUIDE, compileUiTheme } from '@/common/ui/themeProposal';
import { copyText } from '@/renderer/utils/ui/clipboard';
import ThemeProposalBlock from '@/renderer/components/Markdown/ThemeProposalBlock';

const EXAMPLE = {
  version: 1,
  name: 'Quiet workspace',
  font: 'system',
  fontSize: 13,
  chatFontSize: 14,
  radius: 8,
  padding: 12,
  rowHeight: 34,
  palette: {
    background: '#14171D',
    surface: '#20242D',
    text: '#F5F7FA',
    muted: '#C3CBD7',
    accent: '#8DC2F5',
    accentText: '#102033',
    border: '#485262',
  },
};
const EXAMPLE_CSS = compileUiTheme(EXAMPLE);
export default function ThemeCustomizationGuide() {
  const { i18n } = useTranslation();
  const vi = i18n?.language?.startsWith('vi');
  const l = (en: string, vn: string) => (vi ? vn : en);
  const [status, setStatus] = React.useState('');
  const copy = async (value: string) => {
    try {
      await copyText(value);
      setStatus(l('Copied', 'Đã sao chép'));
    } catch {
      setStatus(l('Copy failed', 'Không sao chép được'));
    }
  };
  return (
    <details
      className='settings-theme-guide'
      style={{ borderBottom: '1px solid var(--g-line, var(--color-border-2))', paddingBlock: '8px 12px' }}
    >
      <summary style={{ cursor: 'pointer', fontWeight: 600 }}>
        {l('Theme customization guide', 'Hướng dẫn tùy chỉnh giao diện')}
      </summary>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12, paddingBlock: 12 }}>
        <p>
          {l(
            'Customize shared theme values instead of editing individual screens. Open chat, type /theme followed by your request, preview a sample, and save the proposal. To restore, choose your previous theme in the gallery.',
            'Tùy chỉnh các thông số dùng chung thay vì sửa riêng từng màn hình. Trong chat, nhập /theme cùng yêu cầu, xem mẫu rồi lưu. Muốn quay lại, chọn chủ đề cũ trong thư viện.'
          )}
        </p>
        <p>
          {l(
            'The current contract covers native Hub and shared settings, controls and chat typography. Embedded apps may have their own style. Uninstalled fonts fall back to the system font.',
            'Bộ quy chuẩn hiện áp dụng cho Hub, các thành phần Settings dùng chung và kiểu chữ chat. Ứng dụng nhúng có thể dùng CSS riêng. Font chưa cài sẽ dùng font hệ thống.'
          )}
        </p>
        <p>
          {l(
            'Edit a saved theme in the gallery to access its CSS and the last 10 versions. If a stylesheet hides the controls, press Ctrl+Alt+Shift+R while Tomny is focused to restore the default theme.',
            'Mở chỉnh sửa một chủ đề trong thư viện để sửa CSS và xem 10 phiên bản gần nhất. Nếu CSS che mất nút điều khiển, nhấn Ctrl+Alt+Shift+R khi Tomny đang được chọn để khôi phục mặc định.'
          )}
        </p>
        <table style={{ width: '100%', borderCollapse: 'collapse', textAlign: 'left' }}>
          <thead>
            <tr>
              <th>{l('Property', 'Thuộc tính')}</th>
              <th>{l('Allowed values', 'Giá trị hỗ trợ')}</th>
            </tr>
          </thead>
          <tbody>
            {[
              ['font', 'system, Segoe UI, Inter, Be Vietnam Pro, Arial, Georgia'],
              ['fontSize', '12–18px'],
              ['chatFontSize', '12–22px'],
              ['radius', '0–20px'],
              ['padding', '6–20px'],
              ['rowHeight', '30–52px'],
              ['palette', l('Seven hex colors; readable contrast', '7 màu HEX; kiểm tra tương phản')],
            ].map(([key, value]) => (
              <tr key={key}>
                <td style={{ padding: '6px 8px' }}>{key}</td>
                <td style={{ padding: '6px 8px' }}>{value}</td>
              </tr>
            ))}
          </tbody>
        </table>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <Button
            size='small'
            onClick={() =>
              void copy(
                l(
                  '/theme Make a quiet dark workspace, 13px text, 8px corners and compact spacing.',
                  '/theme Tạo giao diện tối dịu mắt, chữ 13px, bo góc 8px, khoảng cách gọn.'
                )
              )
            }
          >
            {l('Copy prompt', 'Sao chép lệnh mẫu')}
          </Button>
          <Button size='small' onClick={() => void copy(EXAMPLE_CSS)}>
            {l('Copy example CSS', 'Sao chép CSS mẫu')}
          </Button>
          <Button size='small' onClick={() => void copy(UI_THEME_GUIDE)}>
            {l('Copy agent guide', 'Sao chép quy chuẩn cho Agent')}
          </Button>
        </div>
        {status && <span role='status'>{status}</span>}
        <ThemeProposalBlock source={JSON.stringify(EXAMPLE)} />
        <p>
          {l(
            'Advanced CSS: use Add manually to edit CSS. Prefer --tomny-ui-* variables, avoid global input borders, and use the exact shared component selectors when needed. Do not use external URLs or hide permission controls.',
            'CSS nâng cao: dùng Thêm thủ công để chỉnh CSS. Ưu tiên biến --tomny-ui-*, tránh gắn viền lên mọi input và dùng đúng bộ chọn thành phần chung khi cần. Không dùng URL ngoài hoặc ẩn các nút cấp quyền.'
          )}
        </p>
      </div>
    </details>
  );
}
