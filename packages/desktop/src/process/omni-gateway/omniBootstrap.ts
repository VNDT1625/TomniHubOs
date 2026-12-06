/**
 * Compact session bootstrap for remote agents connecting via Omni MCP Gateway.
 *
 * Deliberately separate from buildWorkspacePrimer, which the in-app IDE chat
 * uses independently. Full project rules and tool lists remain available from
 * explicit follow-up tools, never in this first context-consuming response.
 */
import * as path from 'node:path';
import type { OmniGatewayState } from './omniGatewayState';

export type OmniBootstrapResult = Readonly<{
  sessionId: string;
  workspace: Readonly<{ rootPath: string; name: string }>;
  mode: 'strict-ide';
  guide: Readonly<{ rules: readonly string[] }>;
  policy: Readonly<{ allowDangerous: boolean; sessionTtlMs: number }>;
}>;

export type OmniBootstrapInput = Readonly<{
  rootPath: string;
  allowDangerous: boolean;
  sessionTtlMs: number;
    state: OmniGatewayState;
  clientName?: string;
    chatName?: string;
  capabilitiesAvailable?: boolean;
}>;

/** Short operational guidance only; never duplicate repository policy text. */
const COMPACT_GUIDE = [
  'Use Tomny MCP tools instead of native repository tools.',
  'Pass sessionId on every non-omni tool call.',
  'Read MCP tool schemas; never guess required parameters.',
  'Inspect with tomny_context/map/read/search/glob as needed.',
  'For 2+ independent reads/searches/globs, use one workflow_run (see its schema).',
  'Edit with tomny_team_edit/write via MTUI; use tomny_command when authorized.',
  'Respect tool permission denials; never bypass guards.',
] as const;

/** Issues a real Gateway session; payload deliberately stays below 1 KB. */
export const buildOmniBootstrapResult = (input: OmniBootstrapInput): OmniBootstrapResult => {
  const session = input.state.issueSession({
    rootPath: input.rootPath,
        allowDangerous: input.allowDangerous,
    clientName: input.clientName,
    chatName: input.chatName,
  });
  return {
    sessionId: session.sessionId,
    workspace: {
      rootPath: session.rootPath,
      name: path.basename(session.rootPath) || session.rootPath,
    },
    mode: 'strict-ide',
    guide: { rules: input.capabilitiesAvailable ? [...COMPACT_GUIDE, 'For non-IDE tasks, use omni_capability_groups, then omni_capability_tools and omni_capability_call with sessionId; local approval is required.'] : COMPACT_GUIDE },
    policy: {
      allowDangerous: session.allowDangerous,
      sessionTtlMs: input.sessionTtlMs,
    },
  };
};
