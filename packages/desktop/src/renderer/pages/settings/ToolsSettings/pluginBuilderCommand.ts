import { emitter } from '@/renderer/utils/emitter';

export const parseBuildPluginCommand = (input: string): string | undefined =>
  /^\/build-plugin(?:\s+([\s\S]*))?$/iu.exec(input.trim())?.[0] === undefined
    ? undefined
    : input.trim().replace(/^\/build-plugin\s*/iu, '');

export const runBuildPluginCommand = (input: string): boolean => {
  const prompt = parseBuildPluginCommand(input);
  if (prompt === undefined) return false;
  // Never truncate user input silently or forward this local command to a model.
  emitter.emit('plugin.builder.open', { prompt });
  return true;
};
