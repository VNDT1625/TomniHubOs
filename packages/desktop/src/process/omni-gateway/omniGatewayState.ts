/**
  * Session identity and bounded tool history for the local Omni Gateway.
 * Arguments/results are held only as screened, clipped previews; raw payloads
 * and bearer credentials are not intentionally persisted.
 */
import type { OmniToolPreview } from './omniToolPreview';

export type OmniSession = {
  sessionId: string;
  rootPath: string;
  issuedAt: number;
  lastSeenAt: number;
    allowDangerous: boolean;
  clientName?: string;
  chatName?: string;
};
export type OmniSessionSnapshot = OmniSession;
export type OmniRunningTool = { id: number; name: string; startedAt: number };
export type OmniToolHistory = {
  id: number; name: string; startedAt: number; endedAt?: number;
  status: 'running' | 'done' | 'failed';
  input: OmniToolPreview;
  output?: OmniToolPreview;
};
export type OmniMonitoredSession = OmniSessionSnapshot & {
    running: OmniRunningTool[];
  history: OmniToolHistory[];
  completedCalls: number;
  failedCalls: number;
  lastTool?: string;
  lastToolAt?: number;
};
export type OmniGatewayStateDeps = {
  now: () => number;
  newId: () => string;
  sessionTtlMs: number;
};
export type OmniGatewayState = {
  issueSession: (input: { rootPath: string; allowDangerous: boolean; clientName?: string; chatName?: string }) => OmniSession;
  getSession: (sessionId: string) => OmniSession | undefined;
  touch: (sessionId: string) => void;
  expireIdle: () => void;
  snapshot: () => OmniSessionSnapshot[];
  monitorSnapshot: () => OmniMonitoredSession[];
    beginTool: (sessionId: string, name: string, input?: OmniToolPreview) => ((failed?: boolean, output?: OmniToolPreview) => void) | undefined;
  failTool: (sessionId: string) => void;
  onMonitorChange: (listener: () => void) => () => void;
  clear: () => void;
};
export const createOmniGatewayState = (deps: OmniGatewayStateDeps): OmniGatewayState => {
  const sessions = new Map<string, OmniSession>();
  const activities = new Map<
    string,
        { running: OmniRunningTool[]; history: OmniToolHistory[]; completedCalls: number; failedCalls: number; lastTool?: string; lastToolAt?: number }
  >();
  const listeners = new Set<() => void>();
  let nextToolId = 0;
  const changed = (): void => {
    for (const listener of listeners) listener();
  };
  const dropExpired = (): void => {
    const cutoff = deps.now() - deps.sessionTtlMs;
    for (const [id, session] of sessions) {
      if (session.lastSeenAt < cutoff && (activities.get(id)?.running.length ?? 0) === 0) {
        sessions.delete(id);
        activities.delete(id);
        changed();
      }
    }
  };
  return {
        issueSession: ({ rootPath, allowDangerous, clientName, chatName }) => {
      dropExpired();
      const now = deps.now();
            const session: OmniSession = {
        sessionId: deps.newId(), rootPath, issuedAt: now, lastSeenAt: now, allowDangerous,
        ...(clientName?.trim() ? { clientName: clientName.trim().slice(0, 80) } : {}),
        ...(chatName?.trim() ? { chatName: chatName.trim().slice(0, 120) } : {}),
      };
      sessions.set(session.sessionId, session);
      activities.set(session.sessionId, { running: [], history: [], completedCalls: 0, failedCalls: 0 });
      changed();
      return session;
    },
    getSession: (sessionId) => {
      dropExpired();
      return sessions.get(sessionId);
    },
    touch: (sessionId) => {
      const session = sessions.get(sessionId);
      if (session) session.lastSeenAt = deps.now();
    },
    expireIdle: dropExpired,
    snapshot: () => {
      dropExpired();
      return [...sessions.values()].map((s) => ({ ...s }));
    },
    monitorSnapshot: () => {
      dropExpired();
      return [...sessions.values()].map((s) => {
        const activity = activities.get(s.sessionId);
        return {
          ...s,
                    running: (activity?.running ?? []).map((entry) => ({ ...entry })),
          history: (activity?.history ?? []).map((entry) => ({ ...entry, input: { ...entry.input }, ...(entry.output ? { output: { ...entry.output } } : {}) })),
          completedCalls: activity?.completedCalls ?? 0,
          failedCalls: activity?.failedCalls ?? 0,
          ...(activity?.lastTool ? { lastTool: activity.lastTool, lastToolAt: activity.lastToolAt } : {}),
        };
      });
    },
        beginTool: (sessionId, name, input) => {
      const session = sessions.get(sessionId);
      const activity = activities.get(sessionId);
      if (!session || !activity || !/^[a-z][a-z0-9_:.-]{0,127}$/u.test(name)) return undefined;
            const entry = { id: ++nextToolId, name, startedAt: deps.now() };
      const historyEntry: OmniToolHistory = {
        ...entry, status: 'running', input: input ?? { preview: '{}', truncated: false },
      };
      activity.running.push(entry);
      activity.history.unshift(historyEntry);
      // Each session keeps 80 recent tool calls, including failed/unfinished ones.
      if (activity.history.length > 80) activity.history.length = 80;
      session.lastSeenAt = deps.now();
      changed();
            return (failed = false, output) => {
        const index = activity.running.findIndex((item) => item.id === entry.id);
        if (index < 0) return;
                activity.running.splice(index, 1);
        historyEntry.endedAt = deps.now();
        historyEntry.status = failed ? 'failed' : 'done';
        if (output) historyEntry.output = output;
        activity.completedCalls += 1;
        activity.lastTool = name;
        activity.lastToolAt = deps.now();
        changed();
      };
    },
    failTool: (sessionId) => {
      const activity = activities.get(sessionId);
      if (activity) {
        activity.failedCalls++;
        changed();
      }
    },
    onMonitorChange: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    clear: () => {
      sessions.clear();
      activities.clear();
      changed();
    },
  };
};
