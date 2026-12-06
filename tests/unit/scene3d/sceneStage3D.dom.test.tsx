/** @vitest-environment jsdom */
import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import * as THREE from 'three';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import RichUiBlock from '@/renderer/components/Markdown/richUi/RichUiBlock';

const { resolveAssets, prefetchAssets, releaseAssets, assetProgress, saveHtml, narrationMock, colliderBuilder, bodyDescBuilder } = vi.hoisted(() => ({
    resolveAssets: vi.fn(),
  releaseAssets:vi.fn().mockResolvedValue(undefined),
  assetProgress:vi.fn().mockResolvedValue(null),
  prefetchAssets: vi.fn().mockResolvedValue({ prefetched: [] }),
  saveHtml: vi.fn().mockResolvedValue({ canceled: false, path: 'C:/exports/scene.html' }),
  narrationMock: {
    enabled: false,
    supported: false,
    setEnabled: vi.fn(),
    speak: vi.fn(() => true),
    prefetch: vi.fn(),
    stop: vi.fn(),
  },
  colliderBuilder: () => {
    const api = {
      setTranslation: () => api,
      setRestitution: () => api,
      setFriction: () => api,
    };
    return api;
  },
    bodyDescBuilder: () => ({ setTranslation: vi.fn(), setRotation: vi.fn() }),
}));

vi.mock('@/common', () => ({
  ipcBridge: {
    sceneAsset: {
            resolve: { invoke: resolveAssets },
      progress:{invoke:assetProgress},
      release:{invoke:releaseAssets},
      prefetch: { invoke: prefetchAssets },
      status: { invoke: vi.fn() },
    },
    richUiExport: {
      saveHtml: { invoke: saveHtml },
    },
  },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key }),
}));

vi.mock('@/renderer/hooks/system/useNarration', () => ({
  default: () => ({
    enabled: narrationMock.enabled,
    setEnabled: narrationMock.setEnabled,
    speak: narrationMock.speak,
    prefetch: narrationMock.prefetch,
    stop: narrationMock.stop,
    status: 'idle',
    supported: narrationMock.supported,
  }),
}));

vi.mock('@react-three/fiber', () => ({
  Canvas: ({ children, className }: { children: React.ReactNode; className?: string }) => (
    <div className={className} data-testid='r3f-canvas-stub'>
      <canvas aria-label='3d-stage' />
      {children}
    </div>
  ),
  useFrame: vi.fn(),
  useThree: () => ({
    camera: {
      position: new THREE.Vector3(),
      lookAt: vi.fn(),
    },
    invalidate: vi.fn(),
  }),
}));

vi.mock('three/examples/jsm/loaders/GLTFLoader.js', () => ({
  GLTFLoader: class {
    async loadAsync() {
      return { scene: new THREE.Group() };
    }
    load(_url: string, onLoad: (gltf: { scene: unknown }) => void) {
      onLoad({ scene: new THREE.Group() });
    }
  },
}));

vi.mock('@dimforge/rapier3d-compat', () => ({
  default: {
    init: vi.fn().mockResolvedValue(undefined),
    RigidBodyType: { Dynamic: 0, Fixed: 1, KinematicPositionBased: 2 },
    World: class {
      createRigidBody() {
        return {
          setBodyType: vi.fn(),
          setLinvel: vi.fn(),
          applyImpulse: vi.fn(),
          translation: () => ({ x: 0, y: 1, z: 0 }),
          rotation: () => ({ x: 0, y: 0, z: 0, w: 1 }),
                    setNextKinematicTranslation: vi.fn(),
          setNextKinematicRotation: vi.fn(),
          setTranslation: vi.fn(),
          setRotation: vi.fn(),
        };
      }
      createCollider() {
        return {};
      }
      step() {}
      free() {}
    },
    RigidBodyDesc: {
      dynamic: bodyDescBuilder,
      fixed: bodyDescBuilder,
      kinematicPositionBased: bodyDescBuilder,
    },
    ColliderDesc: {
      ball: colliderBuilder,
      cuboid: colliderBuilder,
    },
  },
}));

const scenePayload = JSON.stringify({
  version: 1,
  title: 'Ném xiên 3D mẫu',
  fallbackText: 'Bóng bay parabol dưới trọng lực.',
  blocks: [
    {
      type: 'scene3d',
      engine: 'assets',
      pattern: 'projectile',
      bindings: { angleDeg: 45, speed: 9 },
      captions: [{ at: 0, text: 'Bóng xuất phát' }],
    },
  ],
});

beforeEach(() => {
  resolveAssets.mockReset();
  prefetchAssets.mockClear();
  saveHtml.mockClear();
  narrationMock.enabled = false;
  narrationMock.supported = false;
  narrationMock.setEnabled.mockClear();
  narrationMock.speak.mockReset().mockReturnValue(true);
  narrationMock.prefetch.mockClear();
  narrationMock.stop.mockClear();
  Object.defineProperty(window, 'matchMedia', {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  });
});

afterEach(cleanup);

describe('SceneStage3D DOM and RichUiBlock integration', () => {
  it('resolves catalog assets, mounts R3F stage, renders guards, and exports inert HTML', async () => {
    resolveAssets.mockResolvedValue({
      assets: [
        { id: 'physics.ball', url: 'http://127.0.0.1:41000/s/tok/physics.ball', bytes: 100, triangles: 64 },
        { id: 'env.ground', url: 'http://127.0.0.1:41000/s/tok/env.ground', bytes: 100, triangles: 12 },
        { id: 'util.marker', url: 'http://127.0.0.1:41000/s/tok/util.marker', bytes: 100, triangles: 24 },
      ],
    });

        const { container } = render(<RichUiBlock source={scenePayload} />);
    expect(resolveAssets).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button',{name:'Bắt đầu chạy'}));

    await waitFor(() => {
      expect(screen.getByTestId('r3f-canvas-stub')).toBeInTheDocument();
    });
    expect(screen.getByTestId('rich-ui-scene3d')).toHaveAttribute('data-quality-tier');
    expect(screen.getByText('Bóng xuất phát')).toBeInTheDocument();
    expect(container.querySelector('.tomni-scene3d-guards li')).not.toBeNull();
    expect(container.querySelector('.tomni-scene3d-toolbar')).toHaveAttribute('data-export-ignore', 'true');
    expect(container.querySelectorAll('.tomni-scene3d-control-row')).toHaveLength(3);

    const slider = screen.getByRole('slider', { name: 'Tiến trình' });
    fireEvent.change(slider, { target: { value: '2.5' } });
        expect(screen.getByText('2.5s / 6s')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Mốc trước'}));
    expect(Number((screen.getByRole('slider',{name:'Tiến trình'}) as HTMLInputElement).value)).toBeLessThan(2.5);
    fireEvent.change(screen.getByRole('combobox',{name:'Chọn mốc thời gian'}),{target:{value:'6'}});
    expect(screen.getByText('6.0s / 6s')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Xuất HTML' }));
    await waitFor(() => expect(saveHtml).toHaveBeenCalledTimes(1));
    const htmlArg = saveHtml.mock.calls[0][0].html as string;
    expect(htmlArg).not.toContain('tomni-rich-ui-motion-controls');
    expect(htmlArg).toContain('<img');
  });

    it('shows real progress and releases the exact scene request on close, then starts a new request on reopening',async()=>{
    resolveAssets.mockImplementation(()=>new Promise(()=>{}));
    assetProgress.mockResolvedValue({phase:'download',loaded:450000,total:900000,completed:0,count:3});
    const first=render(<RichUiBlock source={scenePayload}/>);
    fireEvent.click(screen.getByRole('button',{name:'Bắt đầu chạy'}));
    await waitFor(()=>expect(screen.getByText(/50%/)).toBeInTheDocument());
    expect(screen.getByRole('progressbar')).toHaveAttribute('value','450000');
    expect(screen.queryByTestId('r3f-canvas-stub')).not.toBeInTheDocument();
    const requestId=resolveAssets.mock.calls.at(-1)![0].requestId;
    first.unmount();
    expect(releaseAssets).toHaveBeenCalledWith({requestId});
    const second=render(<RichUiBlock source={scenePayload}/>);
    expect(screen.queryByTestId('r3f-canvas-stub')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Bắt đầu chạy'}));
    expect(resolveAssets.mock.calls.at(-1)![0].requestId).not.toBe(requestId);
    second.unmount();assetProgress.mockResolvedValue(null);
  });
    it('adjusts physics parameters, follows guide steps and changes backgrounds without reacquiring the model lease',async()=>{
    resolveAssets.mockResolvedValue({assets:[
      {id:'physics.ball',url:'http://127.0.0.1:41000/s/tok/physics.ball',bytes:100,triangles:64},
      {id:'env.ground',url:'http://127.0.0.1:41000/s/tok/env.ground',bytes:100,triangles:12}
    ]});
    releaseAssets.mockClear();
    const source=JSON.stringify({version:1,title:'Interactive',fallbackText:'Interactive',blocks:[{type:'scene3d',engine:'assets',durationSec:6,environment:{preset:'launchpad'},assets:[{id:'ball',asset:'physics.ball',at:[0,5,0]},{id:'ground',asset:'env.ground'}],physics:{gravity:[0,-9.81,0],bodies:[{target:'ball',type:'dynamic'},{target:'ground',type:'fixed'}]},controls:[{id:'height',kind:'position',target:'ball',axis:1,label:'Độ cao',min:1,max:10,step:1,unit:'m'}],guides:[{id:'first',at:0,target:'ball',anchor:[0.5,1,0.5],title:'Bắt đầu',text:'Quan sát vật thể'},{id:'second',at:3,target:'ground',anchor:[0.5,0.5,0.5],title:'Tiếp đất',text:'Quan sát mặt đất'}],environmentFrames:[{at:3,preset:'forest',light:1}]}]});
    const view=render(<RichUiBlock source={source}/>);
    fireEvent.click(screen.getByRole('button',{name:'Bắt đầu chạy'}));
    await waitFor(()=>expect(screen.getByRole('button',{name:'Tạm dừng'})).toBeEnabled(),{timeout:5000});
    fireEvent.click(screen.getByRole('button',{name:'Tạm dừng'}));
    const requestCount=resolveAssets.mock.calls.length;
    fireEvent.change(screen.getByRole('slider',{name:'Độ cao'}),{target:{value:'8'}});
    expect(screen.getByRole('slider',{name:'Độ cao'})).toHaveValue('8');
    await waitFor(()=>expect(screen.getByRole('button',{name:'Phát'})).toBeEnabled());
    fireEvent.click(screen.getByRole('button',{name:'2. Tiếp đất'}));
    expect(screen.getByRole('slider',{name:'Tiến trình'})).toHaveValue('3');
    expect(screen.getAllByText('Quan sát mặt đất').length).toBeGreaterThan(0);
    expect(screen.getByRole('button',{name:'Xuất video'})).toBeEnabled();
    expect(screen.getByText(/Video dùng ánh sáng nội bộ nhất quán/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button',{name:'Phóng to'}));
    expect(screen.getByRole('button',{name:'Camera tự động'})).toHaveAttribute('aria-pressed','false');
    fireEvent.click(screen.getByRole('button',{name:'Camera tự động'}));
    expect(screen.getByRole('button',{name:'Camera tự động'})).toHaveAttribute('aria-pressed','true');
    fireEvent.click(screen.getByRole('button',{name:'Đặt lại thông số'}));
    expect(screen.getByRole('slider',{name:'Độ cao'})).toHaveValue('5');
    expect(resolveAssets).toHaveBeenCalledTimes(requestCount);
    expect(releaseAssets).not.toHaveBeenCalled();
    view.unmount();
    expect(releaseAssets).toHaveBeenCalledTimes(1);
  });
  it('shows accessible fallback when asset resolution fails', async () => {
    resolveAssets.mockRejectedValue(new Error('offline'));
        render(<RichUiBlock source={scenePayload} />);
    fireEvent.click(screen.getByRole('button',{name:'Bắt đầu chạy'}));

    await waitFor(() => {
      expect(screen.getByRole('alert')).toBeInTheDocument();
    });
    expect(screen.getByRole('alert').textContent).toContain('quỹ đạo parabol');
  });

  it('disables play when prefers-reduced-motion is active', async () => {
    Object.defineProperty(window, 'matchMedia', {
      writable: true,
      value: vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('prefers-reduced-motion'),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    });
    resolveAssets.mockResolvedValue({
      assets: [
        { id: 'physics.ball', url: 'http://127.0.0.1:41000/s/tok/physics.ball', bytes: 100, triangles: 64 },
        { id: 'env.ground', url: 'http://127.0.0.1:41000/s/tok/env.ground', bytes: 100, triangles: 12 },
        { id: 'util.marker', url: 'http://127.0.0.1:41000/s/tok/util.marker', bytes: 100, triangles: 24 },
      ],
    });

        render(<RichUiBlock source={scenePayload} />);
    fireEvent.click(screen.getByRole('button',{name:'Bắt đầu chạy'}));
    await waitFor(() => expect(screen.getByTestId('r3f-canvas-stub')).toBeInTheDocument());
    expect(screen.getByRole('button', { name: 'Phát' })).toBeDisabled();
  });

  it('gates beat advance on narration onEnd so long voice does not get cut off', async () => {
    narrationMock.enabled = true;
    narrationMock.supported = true;
    const endCallbacks: Array<(reason: 'ended' | 'failed' | 'stopped') => void> = [];
    narrationMock.speak.mockImplementation(
      (_text: string, options?: { onEnd?: (reason: 'ended' | 'failed' | 'stopped') => void }) => {
        if (options?.onEnd) endCallbacks.push(options.onEnd);
        return true;
      }
    );
    resolveAssets.mockResolvedValue({
      assets: [
        { id: 'physics.ball', url: 'http://127.0.0.1:41000/s/tok/physics.ball', bytes: 100, triangles: 64 },
        { id: 'env.ground', url: 'http://127.0.0.1:41000/s/tok/env.ground', bytes: 100, triangles: 12 },
        { id: 'util.marker', url: 'http://127.0.0.1:41000/s/tok/util.marker', bytes: 100, triangles: 24 },
      ],
    });

    const multiBeatPayload = JSON.stringify({
      version: 1,
      title: 'Hai nhịp thuyết minh',
      fallbackText: 'Bóng bay qua hai nhịp.',
      blocks: [
        {
          type: 'scene3d',
          engine: 'assets',
          pattern: 'projectile',
          durationSec: 4,
          bindings: { angleDeg: 45, speed: 9 },
          captions: [
            { at: 0, text: 'Nhịp một', narration: 'Lời thuyết minh dài ở nhịp một' },
            { at: 0.4, text: 'Nhịp hai', narration: 'Lời thuyết minh ở nhịp hai' },
          ],
        },
      ],
    });

        render(<RichUiBlock source={multiBeatPayload} />);
    fireEvent.click(screen.getByRole('button',{name:'Bắt đầu chạy'}));
    await waitFor(() => expect(screen.getByTestId('r3f-canvas-stub')).toBeInTheDocument());

        await waitFor(()=>expect(screen.getByRole('button',{name:'Tạm dừng'})).toBeEnabled(),{timeout:5000});
    fireEvent.click(screen.getByRole('button',{name:'Tạm dừng'}));
    fireEvent.change(screen.getByRole('slider',{name:'Tiến trình'}),{target:{value:'0'}});
    narrationMock.speak.mockClear();
    vi.useFakeTimers();
    try {
      fireEvent.click(screen.getByRole('button', { name: 'Phát' }));
      endCallbacks.splice(0,endCallbacks.length-1);
      expect(narrationMock.speak).toHaveBeenCalledTimes(1);
      expect(narrationMock.speak).toHaveBeenNthCalledWith(
        1,
        'Lời thuyết minh dài ở nhịp một',
        expect.objectContaining({ onEnd: expect.any(Function) })
      );
      expect(narrationMock.prefetch).toHaveBeenCalledWith('Lời thuyết minh ở nhịp hai');

      // Advance past the 0.4s second beat while the first voice has not ended yet.
      act(() => {
        vi.advanceTimersByTime(600);
      });
      expect(narrationMock.speak).toHaveBeenCalledTimes(1);
      expect(screen.getByText('Nhịp một')).toBeInTheDocument();
      expect(screen.getByText(/Đang thuyết minh/)).toBeInTheDocument();

      // Once voice 1 ends, the stage advances cleanly to beat 2 and starts voice 2.
      act(() => {
        endCallbacks[0]?.('ended');
      });
      expect(screen.getByText('Nhịp hai')).toBeInTheDocument();
      expect(narrationMock.speak).toHaveBeenCalledTimes(2);
      expect(narrationMock.speak).toHaveBeenNthCalledWith(
        2,
        'Lời thuyết minh ở nhịp hai',
        expect.objectContaining({ onEnd: expect.any(Function) })
      );
    } finally {
      vi.useRealTimers();
    }
  });

    it('loads only the chosen scene among five and releases/reloads independently',async()=>{
    releaseAssets.mockClear();
    resolveAssets.mockImplementation(async({assetIds,requestId})=>({assets:assetIds.map((id:string)=>({id,url:'http://127.0.0.1:41000/s/'+requestId+'/'+id,bytes:100,triangles:24}))}));
    const source=JSON.stringify({version:1,title:'Five scenes',fallbackText:'Five scenes',blocks:Array.from({length:5},(_,i)=>({type:'scene3d',engine:'assets',title:'Cảnh '+(i+1),durationSec:6,assets:[{id:'ball',asset:'physics.ball',at:[0,5,0]}],physics:{bodies:[{target:'ball',type:'dynamic'}]},controls:[{id:'height',kind:'position',target:'ball',axis:1,label:'Độ cao',min:1,max:10,step:1,unit:'m'}]}))});
    const view=render(<RichUiBlock source={source}/>);
    const scene=(i:number)=>within(screen.getAllByTestId('rich-ui-scene3d')[i]);
    expect(screen.getAllByRole('button',{name:'Bắt đầu chạy'})).toHaveLength(5);
    expect(resolveAssets).not.toHaveBeenCalled();
    expect(screen.queryByTestId('r3f-canvas-stub')).not.toBeInTheDocument();
    fireEvent.click(scene(1).getByRole('button',{name:'Bắt đầu chạy'}));
    await waitFor(()=>expect(scene(1).getByRole('button',{name:'Tạm dừng'})).toBeEnabled(),{timeout:5000});
    expect(resolveAssets).toHaveBeenCalledTimes(1);
    const first=resolveAssets.mock.calls[0][0].requestId;
    fireEvent.change(scene(1).getByRole('slider',{name:'Tiến trình'}),{target:{value:'2'}});
    fireEvent.click(scene(3).getByRole('button',{name:'Bắt đầu chạy'}));
    await waitFor(()=>expect(scene(3).getByRole('button',{name:'Tạm dừng'})).toBeEnabled(),{timeout:5000});
    const other=resolveAssets.mock.calls[1][0].requestId;
    expect(screen.getAllByTestId('r3f-canvas-stub')).toHaveLength(2);
    fireEvent.click(scene(1).getByRole('button',{name:'Giải phóng tài nguyên'}));
    expect(scene(1).getByText('Đã giải phóng tài nguyên')).toBeInTheDocument();
    expect(scene(1).getByText('Vị trí đã lưu: 2.0s / 6s')).toBeInTheDocument();
    expect(releaseAssets).toHaveBeenCalledWith({requestId:first});
    expect(releaseAssets).not.toHaveBeenCalledWith({requestId:other});
    expect(screen.getAllByTestId('r3f-canvas-stub')).toHaveLength(1);
    expect(resolveAssets).toHaveBeenCalledTimes(2);
    fireEvent.click(scene(1).getByRole('button',{name:'Bắt đầu chạy'}));
    await waitFor(()=>expect(scene(1).getByRole('button',{name:'Tạm dừng'})).toBeEnabled(),{timeout:5000});
    expect(resolveAssets).toHaveBeenCalledTimes(3);
    const reloaded=resolveAssets.mock.calls[2][0].requestId;
    expect(reloaded).not.toBe(first);
    expect(screen.getAllByRole('button',{name:'Bắt đầu chạy'})).toHaveLength(3);
    view.unmount();
    expect(releaseAssets).toHaveBeenCalledWith({requestId:other});
    expect(releaseAssets).toHaveBeenCalledWith({requestId:reloaded});
  });
    it('releasing a loading scene ignores late completion and only restarts explicitly',async()=>{
    let finish:(result:unknown)=>void=()=>{};
    resolveAssets.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;}));
    const view=render(<RichUiBlock source={scenePayload}/>);
    fireEvent.click(screen.getByRole('button',{name:'Bắt đầu chạy'}));
    const requestId=resolveAssets.mock.calls[0][0].requestId;
    fireEvent.click(screen.getByRole('button',{name:'Giải phóng tài nguyên'}));
    expect(releaseAssets).toHaveBeenCalledWith({requestId});
    await act(async()=>finish({assets:[{id:'physics.ball',url:'http://127.0.0.1:41000/s/old/physics.ball'}]}));
    expect(screen.getByText('Đã giải phóng tài nguyên')).toBeInTheDocument();
    expect(screen.queryByTestId('r3f-canvas-stub')).not.toBeInTheDocument();
    expect(resolveAssets).toHaveBeenCalledTimes(1);
    view.unmount();
  });
  it('keeps legacy diagram scene3d blocks working without engine: assets', () => {
    const legacy = JSON.stringify({
      version: 1,
      title: 'Khối 3D cổ điển',
      fallbackText: 'Một khối hộp ở tâm.',
      blocks: [
        {
          type: 'scene3d',
          solids: [{ id: 'cube', shape: 'box', size: [1, 1, 1] }],
          frames: [{ title: 'Khởi đầu', poses: [{ id: 'cube', position: [0, 0, 0] }] }],
        },
      ],
    });
    render(<RichUiBlock source={legacy} />);
    expect(screen.getByTestId('rich-ui-scene3d')).toBeInTheDocument();
    expect(resolveAssets).not.toHaveBeenCalled();
  });
});
