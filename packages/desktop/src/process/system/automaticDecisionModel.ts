import { app, dialog } from 'electron';
import { ProcessConfig } from '@process/utils/initStorage';
import { getSharedLayaSidecarClient } from '@process/services/security/layaSidecarClient';
import { optionalAiInstalled } from './optionalAiPaths';
import { optionalAiSetupStatus, startOptionalAiSetup } from './optionalAiSetup';
import { resolveDecisionModel, type DecisionModelAction, type DecisionModelStatus } from '@/common/config/decisionModel';

const KEY = 'ai.decisionModel' as const;
/** No download or warmup occurs when reading the automatic decision preference. */
export async function getDecisionModelStatus(): Promise<DecisionModelStatus> {
  const running = getSharedLayaSidecarClient().ready;
  const installed = optionalAiInstalled(app.getPath('userData'), 'laya') || running;
  const setup = optionalAiSetupStatus();
  return {
    selected: resolveDecisionModel(await ProcessConfig.get(KEY), installed),
    installed, running, installing: setup.active === 'laya', installFailed: setup.failed === 'laya',
  };
}

/** Only optional planning/ranking uses this preference. Explicit Laya tools and safety checks remain independent. */
export async function automaticDecisionModelEnabled(): Promise<boolean> {
  try { return (await getDecisionModelStatus()).selected === 'laya'; }
  catch { return false; }
}

export async function handleDecisionModel(input: DecisionModelAction): Promise<DecisionModelStatus> {
  if (input.action === 'get') return getDecisionModelStatus();
  if (input.action === 'select') {
    if (input.model !== 'none' && input.model !== 'laya') throw Error('DECISION_MODEL_INVALID');
    if (input.model === 'laya' && !(await getDecisionModelStatus()).installed) throw Error('LAYA_NOT_INSTALLED');
    await ProcessConfig.set(KEY, input.model);
    return getDecisionModelStatus();
  }
  if (input.action === 'install') {
    const before = await getDecisionModelStatus();
    if (before.installed || before.installing) return before;
    const confirmed = await dialog.showMessageBox({
      type:'question', title:'Laya', message:'Download and install the optional local Laya model and Python dependencies? / Tải Laya và thư viện Python tùy chọn?',
      buttons:['Cancel / Hủy','Install / Cài đặt'], defaultId:0, cancelId:0,
    });
    if (confirmed.response === 1) startOptionalAiSetup('laya');
    return getDecisionModelStatus();
  }
  throw Error('DECISION_MODEL_INVALID_ACTION');
}
