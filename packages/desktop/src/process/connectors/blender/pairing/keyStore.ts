/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Where the pairing secret lives on the Main side (design 3.7). It uses the package secret store that already exists
 * (`PackageSecretPort`, encrypted by the vault with the operating system's protected storage), so no new place on the
 * disk holds a key in clear text.
 *
 * One set in the package's OWN space holds two variables written together:
 *   - `TOMNI_BLENDER_PAIRING_KEY`: `K`, never declared by any connection, so it can only be read by Main's code;
 *   - `TOMNI_BLENDER_AGENT_KEY`: `K_agent = HMAC(K, "agent")`, the variable the stdio server's connection declares, which
 *     the MCP host resolves at launch (a secret placeholder, not a value in a manifest or an argument).
 *
 * Only `own` sets count. A general app set the person granted to the package, with the same variable names, is ignored,
 * so no other source can supply the key that authenticates Main.
 */

import {
  getPackageSecretPort,
  removeOwnPackageSecret,
  type PackageSecretPort,
} from '@process/resources/packageSecrets/packageSecretPort';
import { PAIRING_SECRET_BYTES, deriveRoleKey } from '../protocol';
import { PairingError } from './types';

/** Variable holding `K`. Not an environment variable of any process. */
export const PAIRING_KEY_FIELD = 'TOMNI_BLENDER_PAIRING_KEY';
/** Variable holding `K_agent`; the stdio server connection declares exactly this name in its `env`. */
export const AGENT_KEY_ENV = 'TOMNI_BLENDER_AGENT_KEY';

const SET_LABEL = 'Tomni Blender bridge pairing';
const SET_NOTE = 'Created and replaced by Tomni when you connect Blender. Do not edit.';
const HEX_KEY = new RegExp(`^[0-9a-f]{${PAIRING_SECRET_BYTES * 2}}$`, 'u');

/** The few calls the store needs from a package's secret space. */
export type PairingVault = Readonly<{
  list: PackageSecretPort['list'];
  store: PackageSecretPort['store'];
  resolve: PackageSecretPort['resolve'];
  /** Removes one of the package's own sets; false when it is not one. */
  remove: (handle: string) => Promise<boolean>;
}>;

/** The vault of one package, bound to Main's shared secret vault. Without that wiring every call fails closed. */
export const createPackagePairingVault = (packageId: string): PairingVault => {
  const port = getPackageSecretPort(packageId);
  return {
    list: () => port.list(),
    store: (input) => port.store(input),
    resolve: (handle, fields) => port.resolve(handle, fields),
    remove: (handle) => removeOwnPackageSecret(packageId, handle),
  };
};

export type PairingKeyStore = Readonly<{
  /** `K` of the newest valid set, or undefined when this package is not paired. The caller wipes the buffer. */
  load: () => Promise<Buffer | undefined>;
  /** Replaces whatever is stored with `secret` and `K_agent`, and checks that it reads back. */
  save: (secret: Uint8Array) => Promise<void>;
  /** Removes every pairing set; true when none is left. */
  clear: () => Promise<boolean>;
}>;

const decode = (value: unknown): Buffer | undefined =>
  typeof value === 'string' && HEX_KEY.test(value) ? Buffer.from(value, 'hex') : undefined;

export const createPairingKeyStore = (vault: PairingVault): PairingKeyStore => {
  const pairingSets = async () =>
    (await vault.list())
      .filter(
        (item) =>
          item.origin === 'own' && (item.fields.includes(PAIRING_KEY_FIELD) || item.fields.includes(AGENT_KEY_ENV))
      )
      .toSorted((left, right) => right.updatedAt - left.updatedAt);

  const load = async (): Promise<Buffer | undefined> => {
    let sets: Awaited<ReturnType<typeof pairingSets>>;
    try {
      sets = await pairingSets();
    } catch {
      throw new PairingError('STORE_FAILED', 'the secret store cannot be read');
    }
    for (const set of sets) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- newest first; stops at the first set that is complete and consistent
        const values = await vault.resolve(set.handle, [PAIRING_KEY_FIELD, AGENT_KEY_ENV]);
        const secret = decode(values[PAIRING_KEY_FIELD]);
        const agent = decode(values[AGENT_KEY_ENV]);
        if (secret === undefined || agent === undefined) continue;
        // The two halves must belong together; a mismatch means a damaged or hand-edited set, which is never trusted.
        if (!deriveRoleKey(secret, 'agent').equals(agent)) {
          secret.fill(0);
          continue;
        }
        return secret;
      } catch {
        // A set that cannot be resolved is skipped; the next one may be fine.
      }
    }
    return undefined;
  };

  const clear = async (): Promise<boolean> => {
    let sets: Awaited<ReturnType<typeof pairingSets>>;
    try {
      sets = await pairingSets();
    } catch {
      return false;
    }
    let all = true;
    for (const set of sets) {
      try {
        // oxlint-disable-next-line no-await-in-loop -- a handful of sets, removed one at a time
        if (!(await vault.remove(set.handle))) all = false;
      } catch {
        all = false;
      }
    }
    return all;
  };

  const save = async (secret: Uint8Array): Promise<void> => {
    let key: Buffer;
    let agent: Buffer;
    try {
      key = Buffer.from(secret);
      agent = deriveRoleKey(key, 'agent');
    } catch {
      throw new PairingError('STORE_FAILED', 'the pairing secret is not valid');
    }
    try {
      // The old set is dead once the add-on holds the new key, so it goes first: then no tie between two sets of the
      // same moment can make the old key win. If it cannot be removed the read-back below catches that case.
      await clear();
      await vault.store({
        label: SET_LABEL,
        note: SET_NOTE,
        values: { [PAIRING_KEY_FIELD]: key.toString('hex'), [AGENT_KEY_ENV]: agent.toString('hex') },
      });
    } catch {
      key.fill(0);
      throw new PairingError('STORE_FAILED', 'the pairing secret could not be stored');
    } finally {
      agent.fill(0);
    }
    const stored = await load();
    const same = stored !== undefined && stored.equals(key);
    stored?.fill(0);
    key.fill(0);
    if (!same) throw new PairingError('STORE_FAILED', 'the stored pairing secret could not be read back');
  };

  return { load, save, clear };
};
