import React from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import type { IProvider } from '@/common/config/storage';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ProviderAccountsModal from '@/renderer/pages/settings/ProviderAccountsModal';

const mocks = vi.hoisted(() => ({
  configuration: vi.fn(async () => ({
    ok: true,
        data: [
      { providerId: 'cline', id: 'cline', configured: true, source: 'default' },
      { providerId: 'chatgpt', id: 'chatgpt', configured: true, source: 'default' },
      { providerId: 'codex', id: 'codex', configured: true, source: 'default' },
      { providerId: 'github', id: 'github', configured: false, source: 'missing', sdkImport: true },
    ],
  })),
  status: vi.fn(),
  begin: vi.fn(),
  saveClientConfig: vi.fn(),
  clearClientConfig: vi.fn(),
  fetchCatalog: vi.fn(async () => ({ models: [{ value: 'fixture-model', label: 'fixture-model' }] })),
  deleteProvider: vi.fn(async () => undefined),
  updateProvider: vi.fn(async () => undefined),
  createProvider: vi.fn(async () => undefined),
  claudeLinked: vi.fn(async () => ({ ok: true, data: { status: 'disabled' } })),
}));
vi.mock('@/common', () => ({
  ipcBridge: {
    mode: {
      createProvider: { invoke: mocks.createProvider },
      deleteProvider: { invoke: mocks.deleteProvider },
      updateProvider: { invoke: mocks.updateProvider },
    },
    providerOAuth: {
      configuration: { invoke: mocks.configuration },
      status: { invoke: mocks.status },
      begin: { invoke: mocks.begin },
      saveClientConfig: { invoke: mocks.saveClientConfig },
      clearClientConfig: { invoke: mocks.clearClientConfig },
      claudeLinked: { invoke: mocks.claudeLinked },
    },
  },
}));
vi.mock('@/renderer/pages/settings/oauthProviderVisuals', () => ({ OAUTH_PROVIDER_LOGOS: {} }));
vi.mock('@/renderer/hooks/agent/useModeModeList', () => ({
  fetchSavedProviderModelList: mocks.fetchCatalog,
  providerDiscoveryHint: () => 'Model discovery failed',
}));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string, opts?: { defaultValue: string }) => opts?.defaultValue ?? key }),
}));
vi.mock('@arco-design/web-react', () => {
  const Collapse = ({ children }: { children: React.ReactNode }) => <div>{children}</div>;
  Collapse.Item = ({ children, header }: { children: React.ReactNode; header: string }) => (
    <section aria-label={header}>{children}</section>
  );
  return {
    Collapse,
    Card: ({ children }: { children: React.ReactNode }) => <section>{children}</section>,
    Modal: ({ visible, children }: { visible: boolean; children: React.ReactNode }) =>
      visible ? <div role='dialog'>{children}</div> : null,
    Input: ({
      value,
      onChange,
      placeholder,
      disabled,
      type,
    }: {
      value?: string;
      onChange?: (val: string) => void;
      placeholder?: string;
      disabled?: boolean;
      type?: string;
    }) => (
      <input
        value={value ?? ''}
        onChange={(e) => onChange?.(e.target.value)}
        placeholder={placeholder}
        disabled={disabled}
        type={type}
      />
    ),
    Select: ({ options }: { options: { value: string; label: string }[] }) => (
      <select aria-label='Provider'>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    ),
    Button: ({
      children,
      disabled,
      onClick,
    }: {
      children: React.ReactNode;
      disabled?: boolean;
      onClick?: () => void;
    }) => (
      <button disabled={disabled} onClick={onClick}>
        {children}
      </button>
    ),
    Tag: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
    Popconfirm: ({ children }: { children: React.ReactNode }) => <>{children}</>,
    Message: { useMessage: () => [{ error: vi.fn() }, null] },
  };
});
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
describe('9Router reference coverage', () => {
  it('shows the actual account session failure instead of claiming all providers are unavailable', async () => {
    mocks.configuration.mockResolvedValueOnce({ ok: false, error: 'ACCOUNT_SESSION_UNAUTHENTICATED' } as never);
    render(
      <ProviderAccountsModal
        visible
        providers={[]}
        onClose={() => {}}
        onChanged={async () => undefined}
        onModels={() => {}}
      />
    );
    await screen.findByText('ACCOUNT_SESSION_UNAUTHENTICATED');
    expect(
      screen.getByText('Tomny account session must be verified online. Sign in to Tomny again and refresh.')
    ).toBeInTheDocument();
    expect(screen.queryByText('No sign-in methods are configured')).not.toBeInTheDocument();
    expect(screen.queryByText('Unavailable sign-in methods')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(screen.queryByText('ACCOUNT_SESSION_UNAUTHENTICATED')).not.toBeInTheDocument());
    expect(await screen.findByRole('button', { name: 'Cline' })).toBeInTheDocument();
  });
  it('loads the provider catalog automatically after a reconnect is verified', async () => {
    const id = 'openai-oauth:repair';
    let authorized = false;
    mocks.status.mockImplementation(async ({ providerId }) => ({
      ok: true,
      data: {
        providerId,
        status: authorized ? 'active' : 'missing',
        ...(authorized ? { identity: { kind: 'email', label: 'test@example.test' } } : {}),
      },
    }));
    mocks.begin.mockImplementation(async () => {
      authorized = true;
      return { ok: true, data: { providerId: id, status: 'active' } };
    });
    const providers = [
      { id, platform: 'codex', name: 'OpenAI fixture', auth_type: 'oauth', models: [] },
    ] as IProvider[];
    render(
      <ProviderAccountsModal
        visible
        providers={providers}
        onClose={() => {}}
        onChanged={async () => undefined}
        onModels={() => {}}
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'OpenAI (ChatGPT & Codex)' }));
    await screen.findByText('Not signed in');
    fireEvent.click(screen.getByRole('button', { name: 'Reconnect' }));
    await screen.findByText('fixture-model');
    expect(screen.getByText('test@example.test')).toBeInTheDocument();
    expect(mocks.fetchCatalog).toHaveBeenCalledWith(id);
    expect(mocks.updateProvider).toHaveBeenCalledWith({ id, models: ['fixture-model'] });
  });
  it('does not publish a provisional account or fetch models when no session was saved', async () => {
    const onChanged = vi.fn(async () => undefined);
    mocks.status.mockImplementation(async ({ providerId }) => ({ ok: true, data: { providerId, status: 'missing' } }));
    mocks.begin.mockImplementation(async ({ providerId }) => {
      expect(onChanged).not.toHaveBeenCalled();
      return { ok: true, data: { providerId, status: 'active' } };
    });
    render(
      <ProviderAccountsModal visible providers={[]} onClose={() => {}} onChanged={onChanged} onModels={() => {}} />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'OpenAI (ChatGPT & Codex)' }));
    fireEvent.click(screen.getByRole('button', { name: 'Connect Codex' }));
    await screen.findByText('Browser authorization finished, but no usable session was saved.');
    expect(mocks.deleteProvider).toHaveBeenCalledWith({ id: expect.stringMatching(/^openai-oauth:/) });
    expect(mocks.fetchCatalog).not.toHaveBeenCalled();
  });
  it('groups existing ChatGPT and Codex connections without changing their bindings', async () => {
    mocks.status.mockImplementation(async ({ providerId }: { providerId: string }) => ({
      ok: true,
      data: { providerId, status: 'active' },
    }));
    const providers = [
      { id: 'chatgpt-oauth:one', platform: 'chatgpt', name: 'ChatGPT fixture', auth_type: 'oauth', models: [] },
      { id: 'openai-oauth:two', platform: 'codex', name: 'Codex fixture', auth_type: 'oauth', models: [] },
    ] as IProvider[];
    render(
      <ProviderAccountsModal
        visible
        providers={providers}
        onClose={() => {}}
        onChanged={async () => undefined}
        onModels={() => {}}
      />
    );
    const cards = await screen.findAllByRole('button', { name: 'OpenAI (ChatGPT & Codex)' });
    expect(cards).toHaveLength(1);
    expect(cards[0]).toHaveTextContent('2 accounts');
    fireEvent.click(cards[0]);
    expect(screen.getByText('ChatGPT fixture')).toBeInTheDocument();
    expect(screen.getByText('Codex fixture')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Connect Codex' })).toHaveLength(1);
    expect(screen.queryByText('Codex access')).not.toBeInTheDocument();
    expect(mocks.createProvider).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Back to providers' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'codex' } });
    expect(screen.getAllByRole('button', { name: 'OpenAI (ChatGPT & Codex)' })).toHaveLength(1);
  });
  it.each([true, false])(
    'only connects Codex with approved registration and does not substitute ChatGPT (%s)',
    async (codexConfigured) => {
      mocks.configuration.mockResolvedValueOnce({
        ok: true,
        data: [
                    { providerId: 'codex', id: 'codex', configured: codexConfigured, source: codexConfigured ? 'default' : 'missing' },
          { providerId: 'chatgpt', id: 'chatgpt', configured: true, source: 'default' },
        ],
      });
      mocks.begin.mockResolvedValue({ ok: true, data: { status: 'active' } });
      render(
        <ProviderAccountsModal
          visible
          providers={[]}
          onClose={() => {}}
          onChanged={async () => undefined}
          onModels={() => {}}
        />
      );
      fireEvent.click(await screen.findByRole('button', { name: 'OpenAI (ChatGPT & Codex)' }));
      expect(screen.getAllByRole('button', { name: 'Connect Codex' })).toHaveLength(1);
      if (!codexConfigured) {
        expect(screen.getByRole('button', { name: 'Connect Codex' })).toBeDisabled();
        expect(screen.getByText(/Codex requires a Tomny-specific OAuth registration/)).toBeInTheDocument();
        expect(mocks.begin).not.toHaveBeenCalled();
        expect(mocks.createProvider).not.toHaveBeenCalled();
        return;
      }
      expect(screen.getByRole('button', { name: 'Connect Codex' })).toBeEnabled();
      fireEvent.click(screen.getByRole('button', { name: 'Connect Codex' }));
      const prefix = 'openai-oauth:';
      await waitFor(() =>
        expect(mocks.begin).toHaveBeenCalledWith({ providerId: expect.stringMatching(new RegExp('^' + prefix)) })
      );
      expect(mocks.createProvider).toHaveBeenCalledTimes(1);
      expect(mocks.createProvider).toHaveBeenCalledWith(
        expect.objectContaining({
          id: expect.stringMatching(new RegExp('^' + prefix)),
          platform: 'codex',
          auth_type: 'oauth',
          api_key: '',
        })
      );
    }
  );
  it('offers the approved SDK import independently of a registered OAuth client', async () => {
    mocks.begin.mockResolvedValue({ ok: true, data: { status: 'active' } });
    render(
      <ProviderAccountsModal
        visible
        providers={[]}
        onClose={() => {}}
        onChanged={async () => undefined}
        onModels={() => {}}
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'GitHub Copilot' }));
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeDisabled();
    const button = screen.getByRole('button', { name: 'Import' });
    expect(button).toBeEnabled();
    fireEvent.click(button);
    await waitFor(() =>
      expect(mocks.begin).toHaveBeenCalledWith({ providerId: expect.stringMatching(/^github-copilot-oauth:sdk-/) })
    );
    expect(mocks.createProvider).toHaveBeenCalledWith(
      expect.objectContaining({
        id: expect.stringMatching(/^github-copilot-oauth:sdk-/),
        auth_type: 'oauth',
        platform: 'github-copilot',
        api_key: '',
      })
    );
  });
  it('shows account-specific stored expiry and refreshes status on window focus', async () => {
    const id = 'openai-oauth:one';
    const expiresAt = Date.now() + 60_000;
    mocks.status.mockResolvedValue({
      ok: true,
      data: { providerId: id, status: 'active', expiresAt, identity: { kind: 'email', label: 'fixture@example.test' } },
    });
    const providers = [{ id, platform: 'codex', name: 'Account one', auth_type: 'oauth', models: [] }] as IProvider[];
    render(
      <ProviderAccountsModal
        visible
        providers={providers}
        onClose={() => {}}
        onChanged={async () => undefined}
        onModels={() => {}}
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'OpenAI (ChatGPT & Codex)' }));
    await screen.findByText('Stored credential expires: ' + new Date(expiresAt).toLocaleString());
    expect(screen.getByText('Session active')).toBeInTheDocument();
    expect(screen.getByText('fixture@example.test')).toBeInTheDocument();
    mocks.status.mockResolvedValue({ ok: true, data: { providerId: id, status: 'missing' } });
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    await screen.findByText('Not signed in');
    expect(screen.queryByText(/Stored credential expires:/)).not.toBeInTheDocument();
  });
  it('offers only configured sign-in methods and retains reference diagnostics without claiming coverage', async () => {
    render(
      <ProviderAccountsModal
        visible
        providers={[]}
        onClose={() => {}}
        onChanged={async () => undefined}
        onModels={() => {}}
      />
    );
    await screen.findByRole('button', { name: 'OpenAI (ChatGPT & Codex)' });
    const picker = screen.getByRole('region', { name: 'Choose a provider' });
    expect(within(picker).queryByRole('button', { name: /Cursor/i })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Sign in' })).not.toBeInTheDocument();
    fireEvent.click(within(picker).getByRole('button', { name: 'OpenAI (ChatGPT & Codex)' }));
    expect(screen.getByRole('heading', { name: 'OpenAI (ChatGPT & Codex)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Connect Codex' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Import' })).toBeDisabled();
    expect(screen.queryByText('Account label (optional)')).not.toBeInTheDocument();
    expect(screen.queryByRole('searchbox')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to providers' }));
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'cline' } });
    expect(screen.queryByRole('button', { name: 'OpenAI (ChatGPT & Codex)' })).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Cline' })).toBeInTheDocument();
    fireEvent.change(screen.getByRole('searchbox'), { target: { value: 'no-match' } });
    expect(screen.getByText('No matching providers')).toBeInTheDocument();
    const details = screen.getByText('Unavailable sign-in methods').closest('details')!;
    expect(details).not.toHaveAttribute('open');
    expect(within(details).getAllByText('Not integrated')).toHaveLength(10);
    expect(within(details).queryByText('Configured')).not.toBeInTheDocument();
    expect(mocks.begin).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Link organization' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add to Models' })).not.toBeInTheDocument();
    expect(mocks.claudeLinked).toHaveBeenCalledWith({ action: 'status' });
  });
  it('allows each configurable provider to save and clear its own OAuth client ID', async () => {
    mocks.configuration.mockResolvedValueOnce({
      ok: true,
      data: [
                { providerId: 'codex', id: 'codex', configured: false, source: 'missing' },
        { providerId: 'chatgpt', id: 'chatgpt', configured: true, source: 'default' },
        { providerId: 'xai', id: 'xai', configured: false, source: 'missing' },
      ],
    });
    mocks.saveClientConfig.mockResolvedValueOnce({
      ok: true,
      data: [
                { providerId: 'codex', id: 'codex', configured: true, source: 'saved', maskedClientId: 'app_…5678' },
        { providerId: 'chatgpt', id: 'chatgpt', configured: true, source: 'default' },
        { providerId: 'xai', id: 'xai', configured: false, source: 'missing' },
      ],
    });
    mocks.clearClientConfig.mockResolvedValueOnce({
      ok: true,
      data: [
                { providerId: 'codex', id: 'codex', configured: false, source: 'missing' },
        { providerId: 'chatgpt', id: 'chatgpt', configured: true, source: 'default' },
        { providerId: 'xai', id: 'xai', configured: false, source: 'missing' },
      ],
    });
    render(
      <ProviderAccountsModal
        visible
        providers={[]}
        onClose={() => {}}
        onChanged={async () => undefined}
        onModels={() => {}}
      />
    );
    fireEvent.click(await screen.findByRole('button', { name: 'OpenAI (ChatGPT & Codex)' }));
    expect(screen.getByRole('button', { name: 'Connect Codex' })).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText('Paste approved OAuth Client ID'), {
      target: { value: 'app_user_12345678' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Client ID' }));
    await waitFor(() =>
      expect(mocks.saveClientConfig).toHaveBeenCalledWith({ providerId: 'codex', clientId: 'app_user_12345678' })
    );
        expect(screen.getByRole('button', { name: 'Connect Codex' })).toBeEnabled();
    expect(screen.getByPlaceholderText('Paste approved OAuth Client ID')).toHaveAttribute('type', 'password');
    expect(screen.getByPlaceholderText('Paste approved OAuth Client ID')).toHaveValue('');
    expect(screen.getByText(/app_…5678/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(mocks.clearClientConfig).toHaveBeenCalledWith({ providerId: 'codex' }));
    expect(screen.getByRole('button', { name: 'Connect Codex' })).toBeDisabled();

    fireEvent.click(screen.getByRole('button', { name: 'Back to providers' }));
    const details = screen.getByText('Unavailable sign-in methods').closest('details')!;
    const xaiRow = within(details).getByText('xAI').closest('.oauth-accounts__diagnostic')!;
    fireEvent.click(within(xaiRow as HTMLElement).getByRole('button', { name: 'Configure' }));
    expect(screen.getByRole('heading', { name: 'xAI Grok API' })).toBeInTheDocument();
        expect(screen.getByPlaceholderText('Paste approved OAuth Client ID')).toBeInTheDocument();
  });

  it('uses Main providerId for missing, saved and default client states and keeps GLM project-token setup separate', async () => {
    mocks.configuration.mockResolvedValueOnce({
      ok: true,
      data: [
        { providerId: 'codex', configured: true, source: 'default', maskedClientId: 'defa…1234' },
        { providerId: 'grok-cli', configured: false, source: 'missing' },
        { providerId: 'glm', configured: true, source: 'default' },
      ] as never,
    });
    mocks.saveClientConfig.mockResolvedValueOnce({
      ok: true,
      data: [
        { providerId: 'codex', configured: true, source: 'default', maskedClientId: 'defa…1234' },
        { providerId: 'grok-cli', configured: true, source: 'saved', maskedClientId: 'grok…1234' },
        { providerId: 'glm', configured: true, source: 'default' },
      ] as never,
    });

    render(
      <ProviderAccountsModal
        visible
        providers={[]}
        onClose={() => {}}
        onChanged={async () => undefined}
        onModels={() => {}}
      />
    );

    fireEvent.click(await screen.findByRole('button', { name: 'OpenAI (ChatGPT & Codex)' }));
        expect(within(screen.getByRole('region', { name: 'OAuth Client ID' })).getByRole('status')).toHaveTextContent('Using the default Client ID.');
    expect(screen.getByText(/defa…1234/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Back to providers' }));

    const unavailable = screen.getByText('Unavailable sign-in methods').closest('details')!;
    const grokRow = within(unavailable).getByText('Grok CLI').closest('.oauth-accounts__diagnostic')!;
    fireEvent.click(within(grokRow as HTMLElement).getByRole('button', { name: 'Configure' }));
    expect(screen.getByText('Client ID not configured')).toBeInTheDocument();
    fireEvent.change(screen.getByPlaceholderText('Paste approved OAuth Client ID'), {
      target: { value: 'user-grok-client-123' },
    });
    fireEvent.click(screen.getByRole('button', { name: 'Save Client ID' }));
    await waitFor(() =>
      expect(mocks.saveClientConfig).toHaveBeenCalledWith({
        providerId: 'grok-cli',
        clientId: 'user-grok-client-123',
      })
    );
        expect(within(screen.getByRole('region', { name: 'OAuth Client ID' })).getByRole('status')).toHaveTextContent('Using your saved Client ID (encrypted in local vault).');
    expect(screen.getByText(/grok…1234/)).toBeInTheDocument();
    expect(screen.queryByText('user-grok-client-123')).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Back to providers' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Z.ai GLM Coding (project token)' }));
    expect(
      screen.getByText('GLM uses its approved project-token registration. It does not use a standard OAuth Client ID.')
    ).toBeInTheDocument();
    expect(screen.queryByPlaceholderText('Paste approved OAuth Client ID')).not.toBeInTheDocument();
  });

  it('guides users to the existing Client ID field when Main reports a missing registration', async () => {
    const id = 'grok-cli-oauth:existing';
    mocks.configuration.mockResolvedValueOnce({
      ok: true,
      data: [{ providerId: 'grok-cli', id: 'grok-cli', configured: true, source: 'default' }],
    });
    mocks.status.mockResolvedValue({ ok: true, data: { providerId: id, status: 'missing' } });
    mocks.begin.mockResolvedValueOnce({ ok: false, error: 'PROVIDER_OAUTH_CLIENT_NOT_CONFIGURED' });

    render(
      <ProviderAccountsModal
        visible
        providers={[{ id, platform: 'grok-cli', name: 'Grok CLI account', auth_type: 'oauth', models: [] } as IProvider]}
        onClose={() => {}}
        onChanged={async () => undefined}
        onModels={() => {}}
      />
    );

    fireEvent.click(await screen.findByRole('button', { name: 'Grok CLI (Grok Build)' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Reconnect' }));
    expect(
      await screen.findByText(
        'No approved OAuth Client ID is configured for this provider. Enter the provider-approved Client ID in the field below, save it, then retry sign-in.'
      )
    ).toBeInTheDocument();
  });
});
