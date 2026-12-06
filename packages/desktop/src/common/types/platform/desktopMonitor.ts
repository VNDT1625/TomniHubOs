/** Local-only Desktop monitor. Frames are never published to agent or WebUI transports. */
export type DesktopMonitorSession = {
  sessionId: string;
  windowId: string;
  title: string;
  agentName: string;
  mode: 'background' | 'direct';
  scope: 'window' | 'full_desktop';
  action: string;
  purpose: string;
    expiresAt: number;
  pointer?: { x: number; y: number };
};
export type DesktopMonitorFrame = { sessionId: string; windowId: string; png: string; capturedAt: number } | null;
export interface DesktopMonitorNativeAPI {
  snapshot(conversationId: string): Promise<DesktopMonitorSession[]>;
  frame(input: { conversationId: string; sessionId: string }): Promise<DesktopMonitorFrame>;
  stop(input: { conversationId: string; sessionId: string }): Promise<boolean>;
}
