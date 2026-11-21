import { ConfigProvider } from '@arco-design/web-react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { IProvider } from '@/common/config/storage';
import type { AcpModelInfo } from '@/common/types/platform/acpTypes';
import GuidModelSelector from '@/renderer/pages/guid/components/GuidModelSelector';
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('react-router-dom', () => ({ useNavigate: () => vi.fn() }));
vi.mock('@/renderer/hooks/agent/useModelProviderList', () => ({
  useProvidersQuery: () => ({ data: [] }),
}));

const configuredAppModels = [{
  id: 'app-provider',
  name: 'Configured app provider',
  platform: 'openai',
  enabled: true,
  models: ['wrong-app-model'],
}] as unknown as IProvider[];

const renderSelector = (catalog: AcpModelInfo | null) => {
  const setSelectedAcpModel = vi.fn();
  render(
    <ConfigProvider>
      <GuidModelSelector
        isGeminiMode={false}
        modelList={configuredAppModels}
        current_model={undefined}
        setCurrentModel={vi.fn(async () => {})}
        currentAcpCachedModelInfo={catalog}
        selectedAcpModel={null}
        setSelectedAcpModel={setSelectedAcpModel}
      />
    </ConfigProvider>
  );
  return setSelectedAcpModel;
};

afterEach(cleanup);

describe('GuidModelSelector native CLI isolation', () => {
  it('does not substitute connected app provider models when CLI has no model catalog', () => {
    const onSelect = renderSelector(null);
    const button = screen.getByRole('button', { name: 'conversation.welcome.useCliModel' });
    fireEvent.click(button);
    expect(screen.queryByText('wrong-app-model')).not.toBeInTheDocument();
    expect(screen.queryByText('Configured app provider')).not.toBeInTheDocument();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('renders only model IDs reported by the selected CLI', async () => {
    const onSelect = renderSelector({
      current_model_id: 'cli-default',
      current_model_label: 'Native default',
      available_models: [
        { id: 'cli-default', label: 'Native default' },
        { id: 'cli-alternative', label: 'Native alternative' },
      ],
    });
    fireEvent.click(screen.getByRole('button', { name: /Native default/u }));
    fireEvent.click(await screen.findByText('Native alternative'));
    expect(onSelect).toHaveBeenCalledWith('cli-alternative');
    expect(screen.queryByText('wrong-app-model')).not.toBeInTheDocument();
    expect(screen.queryByText('guid.hubHome.status.automatic')).not.toBeInTheDocument();
  });
});
