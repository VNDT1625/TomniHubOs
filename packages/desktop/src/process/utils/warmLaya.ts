/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

// Imported for its side effect, before the heavy bridge modules, so the Laya sidecar loads its model in a
// separate process while the rest of the app starts. Cold start takes tens of seconds; nothing waits for it.
import { LAYA_WARMUP } from '../services/chatPipeline/decisionTasks';
import { app } from 'electron';
import { configurePackagedLaya, startLayaWarmup } from '../services/security/layaSidecarClient';
import { optionalAiInstalled } from '../system/optionalAiPaths';

const SKIP_FLAGS = new Set(['--version', '-v', '--resetpass']);

const packaged = app?.isPackaged === true;
if (packaged) configurePackagedLaya(app.getPath('userData'));
if (process.argv.some((arg) => SKIP_FLAGS.has(arg))) {
  // Keep CLI output unchanged for --version and --resetpass.
} else if (packaged && !optionalAiInstalled(app.getPath('userData'), 'laya')) {
  console.info('[LayaSidecar] startup warm-up skipped: setup_required');
} else if (process.env.TOMNY_LAYA_EAGER === '0') {
  console.info('[LayaSidecar] startup warm-up skipped: eager_disabled');
} else {
  // This records the request, not readiness; the sidecar logs the actual ready/failure outcome.
  console.info('[LayaSidecar] startup warm-up requested');
  // Fire-and-forget: never blocks window creation or IPC readiness, and never throws into startup.
  startLayaWarmup(LAYA_WARMUP);
}
