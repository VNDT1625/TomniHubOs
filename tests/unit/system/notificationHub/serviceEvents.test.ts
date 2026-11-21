import { describe, expect, it } from 'vitest';
import {
  createServiceNotifier,
  packageUpdateEvent,
  type InternalEvent,
  type ServiceNotifierEntry,
} from '@process/system/hubActivity/notifications/internalNotificationSources';

const row = (state: ServiceNotifierEntry['state'], extra: Partial<ServiceNotifierEntry> = {}): ServiceNotifierEntry => ({
  packageId: 'com.acme.bot',
  connectionId: 'bot',
  title: 'Discord bot',
  state,
  ...extra,
});

describe('service notifications (S16)', () => {
  it('raises one important event when a service enters error, and none for start or run', () => {
    const events: InternalEvent[] = [];
    const feed = createServiceNotifier((event) => events.push(event));
    feed([row('starting')]);
    feed([row('running')]);
    expect(events).toEqual([]);

    feed([row('error', { error: { code: 'RESTART_LIMIT', message: 'The program stopped.' } })]);
    feed([row('error', { error: { code: 'RESTART_LIMIT', message: 'The program stopped.' } })]);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      source: 'system',
      body: 'The program stopped.',
      hint: { level: 'P1', category: 'system', reason: 'service-failed' },
      i18n: { title: 'common.notificationHub.event.serviceFailed', params: { name: 'Discord bot' } },
    });
  });

  it('raises a new event when the same service fails again after it was stopped and started', () => {
    const events: InternalEvent[] = [];
    const feed = createServiceNotifier((event) => events.push(event));
    feed([row('error')]);
    feed([]);
    feed([row('starting')]);
    feed([row('error')]);
    expect(events).toHaveLength(2);
    expect(new Set(events.map((event) => event.key)).size).toBe(2);
  });

  it('keeps a service and a launcher with the same id apart, and bounds the text', () => {
    const events: InternalEvent[] = [];
    const feed = createServiceNotifier((event) => events.push(event));
    feed([row('error', { error: { code: 'X', message: 'y'.repeat(2000) } }), row('error', { kind: 'launcher' })]);
    expect(events).toHaveLength(2);
    expect(events[0]?.body.length).toBeLessThanOrEqual(300);
  });

  it('describes a package update once per remote commit, at the normal priority', () => {
    const first = packageUpdateEvent({ packageId: 'com.acme.bot', title: 'Bot', remoteCommit: 'abc' });
    const again = packageUpdateEvent({ packageId: 'com.acme.bot', title: 'Bot', remoteCommit: 'abc' });
    const newer = packageUpdateEvent({ packageId: 'com.acme.bot', title: 'Bot', remoteCommit: 'def' });
    expect(first.key).toBe(again.key);
    expect(first.key).not.toBe(newer.key);
    expect(first.hint.level).toBe('P2');
    expect(first.i18n.title).toBe('common.notificationHub.event.packageUpdate');
  });
});
