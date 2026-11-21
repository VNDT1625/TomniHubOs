/**
 * Read-only snapshot of the *current* security questions and state fields.
 * This does not assert train/serve parity: current shared decision state is {body},
 * while the intended security contract adds role and destination.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { buildLayaSecurityQuestions } from '../../../packages/desktop/src/process/services/security/layaSemanticEgressModel';

const repo = resolve(fileURLToPath(new URL('../../../', import.meta.url)));
const sources = [
  'packages/desktop/src/process/services/security/layaSemanticEgressModel.ts',
  'packages/desktop/src/process/services/chatPipeline/decisionSession.ts',
  'packages/desktop/src/process/services/chatPipeline/decisionTasks.ts',
] as const;

const sourceHashes = Object.fromEntries(
  sources.map((source) => [
    source,
    createHash('sha256')
      .update(readFileSync(resolve(repo, source)))
      .digest('hex'),
  ])
);

const payload = {
  schemaVersion: 1,
  kind: 'CURRENT_SOURCE_SNAPSHOT_NOT_ACCEPTANCE',
  stateFields: ['body'],
  requiredStateFields: ['body', 'role', 'destination'],
  questions: buildLayaSecurityQuestions(),
  sourceHashes,
};

process.stdout.write(JSON.stringify(payload, null, 2) + '\n');
