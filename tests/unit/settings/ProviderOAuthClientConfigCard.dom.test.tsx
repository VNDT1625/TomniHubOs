import React from 'react';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import ProviderOAuthClientConfigCard from '@/renderer/pages/settings/ProviderOAuthClientConfigCard';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key }),
}));

afterEach(cleanup);

const baseProps = () => ({
  providerId: 'gemini-api-oauth',
  source: 'missing' as const,
  onSave: vi.fn().mockResolvedValue(undefined),
  onClear: vi.fn().mockResolvedValue(undefined),
});

describe('Provider OAuth Client ID settings', () => {
  it('shows the missing state and saves only the entered provider ID and client values', async () => {
    const props = baseProps();
    render(
      <ProviderOAuthClientConfigCard
        {...props}
        clientSecret='[REDACTED]'
        quotaProject
        guideUrl='https://docs.example.test/oauth'
        guideLabel='Google OAuth setup'
      />
    );

    expect(screen.getByRole('status')).toHaveTextContent('Client ID not configured');
    expect(screen.getByRole('link', { name: 'Google OAuth setup' })).toHaveAttribute(
      'href',
      'https://docs.example.test/oauth'
    );
    expect(screen.getByLabelText('Client ID')).toHaveAttribute('type', 'password');
    expect(screen.getByLabelText('Client Secret')).toHaveAttribute('type', 'password');

    fireEvent.change(screen.getByLabelText('Client ID'), { target: { value: 'client-id-value' } });
    fireEvent.change(screen.getByLabelText('Client Secret'), { target: { value: 'client-secret-value' } });
    fireEvent.change(screen.getByLabelText('Google Cloud Quota Project'), { target: { value: 'my-quota-project' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Client ID' }));

    await waitFor(() =>
      expect(props.onSave).toHaveBeenCalledWith({
        providerId: 'gemini-api-oauth',
        clientId: 'client-id-value',
        clientSecret: 'client-secret-value',
        quotaProject: 'my-quota-project',
      })
    );
    expect(screen.getByLabelText('Client ID')).toHaveValue('');
    expect(screen.getByLabelText('Client Secret')).toHaveValue('');
  });

  it('shows the masked default and still allows a user override', async () => {
    const props = baseProps();
    render(<ProviderOAuthClientConfigCard {...props} source='default' maskedClientId='ab••••yz' />);

    expect(screen.getByRole('status')).toHaveTextContent('Using the default Client ID.');
    expect(screen.getByRole('status')).toHaveTextContent('ab••••yz');
    expect(screen.queryByRole('button', { name: 'Clear' })).not.toBeInTheDocument();

    fireEvent.change(screen.getByLabelText('Client ID'), { target: { value: 'custom-client' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Client ID' }));
    await waitFor(() =>
      expect(props.onSave).toHaveBeenCalledWith({
        providerId: 'gemini-api-oauth',
        clientId: 'custom-client',
      })
    );
  });

  it('shows the saved state and clears only the user override by provider ID', async () => {
    const props = baseProps();
    render(<ProviderOAuthClientConfigCard {...props} source='saved' maskedClientId='xy••••89' />);

    expect(screen.getByRole('status')).toHaveTextContent('Using your saved Client ID (encrypted in local vault).');
    expect(screen.getByRole('status')).toHaveTextContent('xy••••89');
    fireEvent.click(screen.getByRole('button', { name: 'Clear' }));
    await waitFor(() => expect(props.onClear).toHaveBeenCalledWith('gemini-api-oauth'));
  });

  it('does not render raw IPC errors that could contain credentials', async () => {
    const props = baseProps();
    props.onSave.mockRejectedValueOnce(new Error('client_secret=must-not-render'));
    render(<ProviderOAuthClientConfigCard {...props} />);

    fireEvent.change(screen.getByLabelText('Client ID'), { target: { value: 'client-id' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save Client ID' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Không lưu được cấu hình OAuth');
    expect(screen.queryByText(/must-not-render/)).not.toBeInTheDocument();
  });
});
