import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import RichUiBlock from '@renderer/components/Markdown/richUi/RichUiBlock';
import { parseRichUiSpec } from '@renderer/components/Markdown/richUi/richUiSpec';
import './richUiTestbench.css';
import { normalizeRichUiFixture } from './normalizeRichUiFixture';

// Raw fixtures are developer-owned JSON, not executable modules. Lazy glob
// is confined to the dev-only route and Vite's existing workspace allowlist.
const fixtures=import.meta.glob('../../../../../../tools/rich-ui-testbench/fixtures/*.json',{query:'?raw',import:'default'}) as Record<string,()=>Promise<string>>;
const MAX_FIXTURE_BYTES=256*1024;

const PROJECTILE_MICROSIM_SCHEMA = JSON.stringify(
  {
    version: 1,
    title: 'Quỹ đạo ném xiên',
    description: 'Một microsim bị giới hạn để dự đoán quỹ đạo, tầm bay và độ cao cực đại.',
    fallbackText:
      'Điều chỉnh vận tốc hoặc góc phóng để quan sát thay đổi của quỹ đạo ném xiên trong điều kiện lý tưởng.',
    blocks: [
      {
        type: 'microsim',
        title: 'Dự đoán quỹ đạo',
        prompt: 'Thử thay đổi vận tốc và góc phóng. Góc nào cho tầm bay xa nhất khi không có lực cản không khí?',
        speed: 14,
        angleDeg: 45,
        gravity: 9.8,
        assumptions: [
          'Bỏ qua lực cản không khí.',
          'Vật rơi về cùng độ cao lúc phóng.',
          'Gia tốc trọng trường không đổi.',
        ],
      },
    ],
  },
  null,
  2
);

const PASSIVE_HOME_FLOOR_PLAN_SCHEMA = JSON.stringify(
  {
    version: 1,
    title: 'Mặt bằng nhà thông gió thụ động',
    description: 'Mặt bằng khái niệm để so sánh luồng di chuyển và giếng trời trước khi tạo walkthrough.',
    fallbackText:
      'Phòng khách nối với sân trong và các không gian riêng. Đây là sơ đồ khái niệm, không phải bản vẽ thi công.',
    blocks: [
      {
        type: 'floor-plan',
        title: 'Luồng di chuyển và lấy sáng',
        rooms: [
          {
            id: 'living',
            label: 'Phòng khách',
            detail: 'Đón gió trước',
            x: 70,
            y: 100,
            width: 300,
            height: 200,
            tone: 'info',
          },
          {
            id: 'courtyard',
            label: 'Sân trong',
            detail: 'Lấy sáng + thoát nhiệt',
            x: 430,
            y: 100,
            width: 220,
            height: 200,
            tone: 'success',
          },
          {
            id: 'bedroom',
            label: 'Phòng ngủ',
            detail: 'Thông gió chéo',
            x: 710,
            y: 100,
            width: 220,
            height: 200,
            tone: 'neutral',
          },
          {
            id: 'service',
            label: 'Bếp + phụ trợ',
            detail: 'Đệm nhiệt phía sau',
            x: 250,
            y: 360,
            width: 320,
            height: 130,
            tone: 'warning',
          },
        ],
        circulation: [
          { from: 'living', to: 'courtyard' },
          { from: 'courtyard', to: 'bedroom' },
          { from: 'living', to: 'service' },
        ],
        assumptions: [
          'Sơ đồ khái niệm, không theo tỷ lệ thi công.',
          'Luồng gió cần được kiểm chứng theo khí hậu địa phương.',
        ],
      },
    ],
  },
  null,
  2
);

const PROJECTILE_3D_ASSETS_SCHEMA = JSON.stringify(
  {
    version: 1,
    title: 'Ném xiên 3D với asset và Rapier',
    description: 'Cảnh 3D thật dựng từ GLB catalog dev, chạy vật lý Rapier và camera director.',
    fallbackText: 'Quả bóng được ném với vận tốc ban đầu, bay theo quỹ đạo parabol và chạm mặt đất.',
    blocks: [
      {
        type: 'scene3d',
        engine: 'assets',
        pattern: 'projectile',
        bindings: {
          angleDeg: 45,
          speed: 9,
        },
        captions: [
          { at: 0, text: 'Bóng rời điểm xuất phát ở góc 45°', narration: 'Bóng được phóng ở góc 45 độ.' },
          { at: 2.2, text: 'Quỹ đạo parabol dưới trọng lực đều' },
        ],
        fallbackText: 'Quả bóng được ném với vận tốc ban đầu, bay theo quỹ đạo parabol và chạm mặt đất.',
      },
    ],
  },
  null,
  2
);

const HUB_ARCHITECTURE_DIAGRAM_SCHEMA = JSON.stringify(
  {
    version: 1,
    title: 'Hub Agent OS: đường chạy được quản trị',
    description:
      'Sơ đồ kiến trúc cho thấy renderer chỉ dùng dữ liệu đã xác thực; policy và secrets không đi vào model context.',
    fallbackText:
      'Yêu cầu đi từ người dùng qua Hub policy và RunKernel. Adapter chỉ thực hiện transport được duyệt. Secrets ở main process; mọi run có audit receipt.',
    blocks: [
      {
        type: 'diagram',
        title: 'Run lifecycle và trust boundary',
        nodes: [
          { id: 'user', label: 'Người dùng', description: 'Mục tiêu + chấp thuận', x: 150, y: 280, tone: 'neutral' },
          { id: 'hub', label: 'Hub policy', description: 'Capability + egress', x: 360, y: 280, tone: 'warning' },
          { id: 'kernel', label: 'RunKernel', description: 'State + limits + receipt', x: 570, y: 280, tone: 'info' },
          {
            id: 'adapter',
            label: 'Provider adapter',
            description: 'Transport trung lập',
            x: 790,
            y: 180,
            tone: 'neutral',
          },
          { id: 'audit', label: 'Audit evidence', description: 'Transition bền vững', x: 790, y: 390, tone: 'success' },
        ],
        edges: [
          { from: 'user', to: 'hub' },
          { from: 'hub', to: 'kernel' },
          { from: 'kernel', to: 'adapter' },
          { from: 'kernel', to: 'audit' },
        ],
        legend: [
          'Hub quyết định policy; adapter không tự cấp capability.',
          'Secret chỉ ở main process hoặc runtime cô lập.',
          'Mỗi run được quản trị có receipt cuối cùng.',
        ],
      },
    ],
  },
  null,
  2
);

/** Development-only entry point that exercises the exact production RichUiBlock contract. */
const RichUiSchemaPlayground: React.FC = () => {
  const { t } = useTranslation();
  const [source, setSource] = useState(PROJECTILE_MICROSIM_SCHEMA);
    const [fixture,setFixture]=useState('');
  const [loadError,setLoadError]=useState('');
  const [loading,setLoading]=useState(false);
  const [viewport,setViewport]=useState('wide');
  const [adaptFixture,setAdaptFixture]=useState(false);
  const previewSource=useMemo(()=>adaptFixture?normalizeRichUiFixture(source):source,[source,adaptFixture]);
  const result = useMemo(() => parseRichUiSpec(previewSource), [previewSource]);
  const loadFixture=async(path:string)=>{
    if(!fixtures[path]||loading)return;
    setFixture(path);setLoading(true);setLoadError('');
    try{const raw=await fixtures[path]();if(new Blob([raw]).size>MAX_FIXTURE_BYTES)throw Error('Fixture too large');setSource(raw);}
    catch{setLoadError('Cannot load fixture (maximum 256 KiB).');}
    finally{setLoading(false);}
  };
  const loadFile=async(file?:File)=>{
    if(!file||loading)return;
    setLoading(true);setLoadError('');
    try{if(file.size>MAX_FIXTURE_BYTES)throw Error('Fixture too large');setSource(await file.text());setFixture('');}
    catch{setLoadError('Cannot read JSON file (maximum 256 KiB).');}
    finally{setLoading(false);}
  };
  const status = result.ok
    ? t('messages.richUiSchemaValid', { defaultValue: 'Schema hợp lệ: renderer sản phẩm đang được dùng.' })
    : t('messages.richUiSchemaInvalid', { defaultValue: 'Schema không hợp lệ: renderer sản phẩm sẽ hiện fallback.' });

  return (
    <main className='tomni-rich-ui-playground'>
      <header className='tomni-rich-ui-playground__header'>
        <p className='tomni-rich-ui-playground__eyebrow'>Development only</p>
        <h1>{t('messages.richUiSchemaPlayground', { defaultValue: 'Rich UI schema playground' })}</h1>
        <p>
          {t('messages.richUiSchemaPlaygroundDescription', {
            defaultValue:
              'JSON được chuyển nguyên vẹn vào RichUiBlock của sản phẩm. Không có mock renderer hay parser thay thế.',
          })}
        </p>
      </header>

      <div className='tomni-rich-ui-playground__grid'>
        <section
          className='tomni-rich-ui-playground__editor'
          aria-label={t('messages.richUiSchemaInput', { defaultValue: 'Rich UI JSON schema' })}
        >
          <div className='tomni-rich-ui-playground__editor-heading'>
            <strong>{t('messages.richUiSchemaInput', { defaultValue: 'Rich UI JSON schema' })}</strong>
            <div className='tomni-rich-ui-playground__presets'>
              <button type='button' onClick={() => setSource(PROJECTILE_MICROSIM_SCHEMA)}>
                {t('messages.richUiSchemaReset', { defaultValue: 'Microsim mẫu' })}
              </button>
              <button type='button' onClick={() => setSource(HUB_ARCHITECTURE_DIAGRAM_SCHEMA)}>
                {t('messages.richUiSchemaArchitecture', { defaultValue: 'Sơ đồ kiến trúc mẫu' })}
              </button>
              <button type='button' onClick={() => setSource(PASSIVE_HOME_FLOOR_PLAN_SCHEMA)}>
                {t('messages.richUiSchemaFloorPlan', { defaultValue: 'Mặt bằng mẫu' })}
              </button>
              <button type='button' onClick={() => setSource(PROJECTILE_3D_ASSETS_SCHEMA)}>
                {t('messages.richUiSchemaScene3d', { defaultValue: 'Cảnh 3D mẫu' })}
              </button>
            </div>
          </div>
                    <div className='rich-ui-testbench-toolbar'>
            <label>Repo fixture <select value={fixture} disabled={loading} onChange={e=>void loadFixture(e.target.value)}>
              <option value=''>Select JSON fixture</option>
              {Object.keys(fixtures).sort().map(path=><option key={path} value={path}>{path.split('/').pop()}</option>)}
            </select></label>
            <label>Open JSON <input type='file' accept='.json,application/json' disabled={loading} onChange={e=>{void loadFile(e.target.files?.[0]);e.target.value='';}}/></label>
            <button type='button' onClick={()=>{try{setSource(JSON.stringify(JSON.parse(source),null,2));setLoadError('');}catch{setLoadError('Invalid JSON; input unchanged.');}}}>Format JSON</button>
            <label><input type='checkbox' checked={adaptFixture} onChange={e=>setAdaptFixture(e.target.checked)}/> Adapt legacy fixtures for preview</label>
          </div>
          {loadError&&<p role='alert'>{loadError}</p>}
          <textarea

            value={source}
            onChange={(event) => setSource(event.target.value)}
            spellCheck={false}
            aria-label={t('messages.richUiSchemaInput', { defaultValue: 'Rich UI JSON schema' })}
          />
          <p className={`tomni-rich-ui-playground__status ${result.ok ? 'is-valid' : 'is-invalid'}`} role='status'>
                        {status}{result.ok ? ' · '+result.spec.blocks.length+' valid block(s)' : ''}{previewSource!==source?' · Adapted preview (original JSON unchanged)':''}

          </p>
        </section>

        <section
          className='tomni-rich-ui-playground__preview'
          aria-label={t('messages.richUiSchemaPreview', { defaultValue: 'Bản render sản phẩm' })}
        >
          <div className='tomni-rich-ui-playground__preview-heading'>
            <strong>{t('messages.richUiSchemaPreview', { defaultValue: 'Bản render sản phẩm' })}</strong>
            <span>
              {t('messages.richUiSchemaPipeline', { defaultValue: 'parseRichUiSpec → RichUiBlock → native renderer' })}
            </span>
          </div>
                    <div className='rich-ui-testbench-toolbar'>
            <label>Preview width <select value={viewport} onChange={e=>setViewport(e.target.value)}>
              <option value='wide'>Wide</option><option value='640'>640 px</option><option value='360'>360 px</option>
            </select></label>
          </div>
          <div className='rich-ui-testbench-preview' style={{maxWidth:viewport==='wide'?undefined:Number(viewport)}}>
            <RichUiBlock source={previewSource} />
          </div>
        </section>
      </div>
    </main>
  );
};

export default RichUiSchemaPlayground;
