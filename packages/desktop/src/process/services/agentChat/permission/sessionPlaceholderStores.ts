/**
 * One placeholder store and one tool gate per conversation (AP-17). The Laya send path, the native conversation bridge
 * and the Tomny adapter read the same instances, so a placeholder masked in a send resolves only in a host-run tool call
 * of that conversation. Ending the conversation disposes its store and gate, as the vault session scope is removed.
 */
import type { SessionSecretVault } from '@process/agentRuntime/secretVault';
import {
  createSessionTempSecretStore,
  type SessionTempSecretStore,
} from '@process/services/security/sessionTempSecrets';
import { createPlaceholderToolGate, type PlaceholderToolGate } from './placeholderToolGate';

export type SessionPlaceholderStores = Readonly<{
  /** The conversation's placeholder store, created on first use. Values live in the vault's session scope. */
  storeFor(conversationId: string): SessionTempSecretStore;
  /** The conversation's gate over the same store. Its remembered approvals last until the conversation ends. */
  gateFor(conversationId: string): PlaceholderToolGate;
  /** Disposes the conversation's store and gate once the conversation has ended. Never throws. */
  end(conversationId: string): void;
}>;

/** Creates the registry over one vault. Every caller that receives the same registry shares the same instances. */
export const createSessionPlaceholderStores = (vault: SessionSecretVault): SessionPlaceholderStores => {
  const stores = new Map<string, SessionTempSecretStore>();
  const gates = new Map<string, PlaceholderToolGate>();

  const storeFor = (conversationId: string): SessionTempSecretStore => {
    let store = stores.get(conversationId);
    if (!store) {
      store = createSessionTempSecretStore({ vault, sessionId: conversationId });
      stores.set(conversationId, store);
    }
    return store;
  };

  const gateFor = (conversationId: string): PlaceholderToolGate => {
    let gate = gates.get(conversationId);
    if (!gate) {
      gate = createPlaceholderToolGate({ store: storeFor(conversationId) });
      gates.set(conversationId, gate);
    }
    return gate;
  };

  const end = (conversationId: string): void => {
    const store = stores.get(conversationId);
    stores.delete(conversationId);
    gates.get(conversationId)?.dispose();
    gates.delete(conversationId);
    if (store) void store.dispose().catch((): undefined => undefined);
  };

  return Object.freeze({ storeFor, gateFor, end });
};
