export type DecisionModel = 'none' | 'laya';
export interface DecisionModelStatus {
  selected: DecisionModel;
  installed: boolean;
  running: boolean;
  installing: boolean;
  installFailed: boolean;
}
export type DecisionModelAction = {action:'get'|'install'} | {action:'select';model:DecisionModel};

/** An installed Laya is the default only when the user has not explicitly chosen None. */
export function resolveDecisionModel(preference: unknown, available: boolean): DecisionModel {
  if (!available || (preference !== undefined && preference !== 'laya')) return 'none';
  return 'laya';
}
