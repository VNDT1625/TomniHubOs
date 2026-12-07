/**
 * Each native Social activation owns its own lease. Revocation blocks every
 * old IPC closure before draining already-admitted work, so database/view
 * teardown cannot race an in-flight request or a later activation.
 */
export const createSocialRuntimeLease = () => {
  let active = true;
  const running = new Set<Promise<unknown>>();

  const run = async <T>(operation: () => T | Promise<T>): Promise<T> => {
    if (!active) throw new Error('SOCIAL_PACKAGE_NOT_ACTIVE');
    const task = Promise.resolve().then(() => {
      if (!active) throw new Error('SOCIAL_PACKAGE_NOT_ACTIVE');
      return operation();
    });
    running.add(task);
    try {
      return await task;
    } finally {
      running.delete(task);
    }
  };

  const close = async (): Promise<void> => {
    active = false;
    await Promise.allSettled([...running]);
  };

  return Object.freeze({ run, close });
};
