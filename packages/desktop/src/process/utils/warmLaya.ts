/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

// Imported for its side effect, before the heavy bridge modules, so the Laya sidecar loads its model in a
// separate process while the rest of the app starts. Cold start takes tens of seconds; nothing waits for it.
import { LAYA_WARMUP } from '../services/chatPipeline/decisionTasks';
import { startLayaWarmup } from '../services/security/layaSidecarClient';

const SKIP_FLAGS = new Set(['--version', '-v', '--resetpass']);

if (process.env.TOMNY_LAYA_EAGER !== '0' && !process.argv.some((arg) => SKIP_FLAGS.has(arg))) {
  // Fire-and-forget: never blocks window creation or IPC readiness, and never throws into startup.
  startLayaWarmup(LAYA_WARMUP);
}
