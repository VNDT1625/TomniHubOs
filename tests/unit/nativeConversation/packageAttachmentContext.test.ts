/**
 * @license
 * Copyright 2026 Tomny
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * The run identity of a send carries the enabled package plugins in every capability mode (2026-10-16). Manual sends keep
 * their snapshot servers unchanged; auto sends keep their narrowed snapshot. In both, a package server joins the MCP list
 * by name (the snapshot keeps priority), and its name becomes a tool pattern, so its tools are allowed to run.
 */
import { describe, expect, it } from 'vitest';
import type { CoreMcpServer } from '@process/experimentalCore/adapters/coreAdapter';
import { tomnyMcpServerCommand } from '@process/experimentalCore/adapters/tomnyCoreAdapter';
import { resolveCoreToolCatalogPolicy } from '@process/experimentalCore/experimentalCoreRuntime';
import {
  renderAttachedMcpHint,
  type CapabilityTurn,
  type PackageAttachmentTurn,
} from '@process/services/chatPipeline/stages/capabilitySelect';
import { contextIdentityFor, manualAttachedServerNames } from '@process/services/database/nativeConversation/service';
import type { TChatConversation } from '@/common/config/storage';

const conversation = (extra: Record<string, unknown>): TChatConversation =>
  ({ id: 'conv-identity', type: 'acp', extra }) as unknown as TChatConversation;

const snapshot = {
  id: 'snap-1',
  name: 'snap-server',
  transport: { type: 'stdio', command: 'node', args: ['snap.js'] },
};

const packageSession = {
  id: 'pkgconn:context-mode:source',
  name: 'context-mode-source',
  transport: { type: 'stdio', command: 'npx', args: ['-y', 'context-mode'] },
};

const packageTurn: PackageAttachmentTurn = {
  mcpServers: [packageSession],
  attachedServerIds: [packageSession.id],
  hint: 'Enabled plugins are attached.',
};

const autoTurn: CapabilityTurn = {
  mode: 'auto',
  mcpServerIds: [],
  mcpServers: [],
  skillNames: [],
  hookIds: [],
  method: 'keyword',
  unusable: 0,
  hint: '',
};

describe('the run identity carries enabled package plugins in every mode', () => {
    it('never restores a saved package launch unless a live turn attachment supplies it', () => {
    const chat = conversation({ capabilityMode: 'manual', applied_plugin_scopes: [], session_mcp_servers: [snapshot, packageSession] });
    expect(contextIdentityFor(chat).mcpServers?.map(server => server.name)).toEqual(['snap-server']);
    expect(contextIdentityFor(chat, '', undefined, undefined, packageTurn).mcpServers?.map(server => server.name)).toEqual(['snap-server', 'context-mode-source']);
  });

  it('manual send: the package server joins the snapshot servers, snapshot first', () => {
    const identity = contextIdentityFor(
      conversation({ capabilityMode: 'manual', session_mcp_servers: [snapshot] }),
      '',
      undefined,
      undefined,
      packageTurn
    );
        expect((identity.mcpServers ?? []).map((item) => item.name)).toEqual(['snap-server', 'context-mode-source']);
    expect(identity.mcpServers?.find((item) => item.name === 'context-mode-source')?.registryId).toBe(packageSession.id);
  });

  it('manual send without a package plugin keeps the snapshot servers unchanged', () => {
    const identity = contextIdentityFor(
      conversation({ capabilityMode: 'manual', session_mcp_servers: [snapshot] }),
      '',
      undefined,
      undefined,
      undefined
    );
    expect((identity.mcpServers ?? []).map((item) => item.name)).toEqual(['snap-server']);
  });

  it('auto send: the snapshot stays narrowed to the auto choice, and the package server is still added', () => {
    const identity = contextIdentityFor(
      conversation({ capabilityMode: 'auto', session_mcp_servers: [snapshot] }),
      '',
      undefined,
      autoTurn,
      packageTurn
    );
    expect((identity.mcpServers ?? []).map((item) => item.name)).toEqual(['context-mode-source']);
  });

  it('auto send: a server the auto select chose loads eagerly, and an unchosen snapshot server is not restored', () => {
    const other = {
      id: 'snap-2',
      name: 'other-server',
      transport: { type: 'stdio', command: 'node', args: ['other.js'] },
    };
    const identity = contextIdentityFor(
      conversation({ capabilityMode: 'auto', session_mcp_servers: [snapshot, other] }),
      '',
      undefined,
      { ...autoTurn, mcpServerIds: ['snap-1'] },
      undefined
    );
    const servers = identity.mcpServers ?? [];
    expect(servers.map((item) => item.name)).toEqual(['snap-server']);
    expect(servers[0]).toMatchObject({ deferred: false });
  });

  it('a package plugin attaches with eager tools in every mode, so the engine lists them without ToolSearch', () => {
    const identity = contextIdentityFor(
      conversation({ capabilityMode: 'manual' }),
      '',
      undefined,
      undefined,
      packageTurn
    );
    const server = (identity.mcpServers ?? []).find((item) => item.name === 'context-mode-source');
    expect(server).toBeDefined();
    expect(server).toMatchObject({ deferred: false });
    expect(tomnyMcpServerCommand(server as CoreMcpServer)).toMatchObject({
      type: 'add_mcp_server',
      name: 'context-mode-source',
      deferred: false,
    });
  });

  it('the package server name becomes a tool pattern of the run, so its MCP tools are allowed', () => {
    const identity = contextIdentityFor(
      conversation({ capabilityMode: 'manual' }),
      '',
      undefined,
      undefined,
      packageTurn
    );
    const policy = resolveCoreToolCatalogPolicy(undefined, false, identity.mcpServers ?? []);
    expect(policy.patterns).toContain('mcp__context-mode-source__*');
  });
});

describe('chat (+) attachments load eagerly in manual mode', () => {
  const chatServer = {
    id: 'chat-1',
    name: 'chat-server',
    transport: { type: 'stdio', command: 'node', args: ['chat.js'] },
  };

  it('a manual chat attachment is eager, and its core command carries deferred false', () => {
    const identity = contextIdentityFor(
      conversation({ capabilityMode: 'manual', selected_session_mcp_servers: [chatServer] }),
      ''
    );
    const server = (identity.mcpServers ?? []).find((item) => item.name === 'chat-server');
    expect(server).toMatchObject({ deferred: false });
    expect(tomnyMcpServerCommand(server as CoreMcpServer)).toMatchObject({
      type: 'add_mcp_server',
      name: 'chat-server',
      deferred: false,
    });
  });

  it('a durable session snapshot of a manual chat is eager too', () => {
    const identity = contextIdentityFor(
      conversation({ capabilityMode: 'manual', session_mcp_servers: [snapshot] }),
      ''
    );
    expect(identity.mcpServers).toEqual([expect.objectContaining({ name: 'snap-server', deferred: false })]);
  });

  it('a server a non-chat surface owns keeps the deferred default in manual mode', () => {
    const identity = contextIdentityFor(
      conversation({ capabilityMode: 'manual', surface: 'ide', selected_session_mcp_servers: [chatServer] }),
      ''
    );
    const server = (identity.mcpServers ?? []).find((item) => item.name === 'chat-server');
    expect(server).toBeDefined();
    expect(server).not.toHaveProperty('deferred', false);
  });

  it('an auto conversation restored without a turn choice keeps its snapshot servers deferred as before', () => {
    const identity = contextIdentityFor(conversation({ capabilityMode: 'auto', session_mcp_servers: [snapshot] }), '');
    const server = (identity.mcpServers ?? []).find((item) => item.name === 'snap-server');
    expect(server).toBeDefined();
    expect(server).not.toHaveProperty('deferred', false);
  });

  it('a manual chat with nothing attached has no servers, names none, and gets no hint', () => {
    const plain = conversation({ capabilityMode: 'manual' });
    expect(contextIdentityFor(plain, '').mcpServers).toBeUndefined();
    expect(manualAttachedServerNames(plain)).toEqual([]);
    expect(renderAttachedMcpHint(manualAttachedServerNames(plain))).toBeUndefined();
  });

  it('names only the manual chat attachments that the package block does not already describe', () => {
    const chat = conversation({
      capabilityMode: 'manual',
      selected_session_mcp_servers: [chatServer, { ...packageSession, name: 'context-mode-source' }],
    });
    const names = manualAttachedServerNames(chat, ['context-mode-source']);
    expect(names).toEqual(['chat-server']);
    expect(renderAttachedMcpHint(names)).toContain(
      'Attached MCP servers of this conversation are already loaded: chat-server.'
    );
  });

  it('auto and non-chat conversations name no manual attachment', () => {
    expect(
      manualAttachedServerNames(conversation({ capabilityMode: 'auto', selected_session_mcp_servers: [chatServer] }))
    ).toEqual([]);
    expect(
      manualAttachedServerNames(
        conversation({ capabilityMode: 'manual', surface: 'ide', selected_session_mcp_servers: [chatServer] })
      )
    ).toEqual([]);
  });
});
