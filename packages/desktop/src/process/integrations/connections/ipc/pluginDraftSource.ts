import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pluginDraftSchema } from '@/common/types/platform/pluginDraft';
import { parseHooksConfig } from '@/common/integrations/hooks';

/** Only fixed, validated source paths; never accepts a renderer-supplied filesystem path. */
export async function materializePluginDraft(raw: unknown): Promise<{ root: string; dispose(): Promise<void> }> {
  const draft = pluginDraftSchema.parse(raw);
  const temp = await mkdtemp(path.join(tmpdir(), 'tomny-plugin-'));
  const root = path.join(temp, draft.name);
  const dispose = () => rm(temp, { recursive: true, force: true });
  const write = async (relative: string, content: string) => {
    const target = path.join(root, ...relative.split('/'));
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, content, { encoding: 'utf8', flag: 'wx' });
  };
  try {
    await write('.claude-plugin/plugin.json', JSON.stringify({ name: draft.name, description: draft.description, version: '1.0.0' }, null, 2));
    const remote: Record<string, unknown> = Object.create(null);
    for (const component of draft.components) {
      if (component.kind === 'mcp') {
        remote[component.id] = { type: 'http', url: component.url, description: component.description };
      } else if (component.kind === 'hook') {
        const document: unknown = JSON.parse(component.body);
        const parsed = parseHooksConfig(document);
        if (!parsed.handlers.length || parsed.issues.length || parsed.handlers.some(handler => handler.unsupported)) throw new Error('PLUGIN_HOOK_CONFIG_INVALID');
        await write('hooks/hooks.json', JSON.stringify(document, null, 2));
      } else {
        const name = component.id;
        const frontmatter = '---\nname: ' + name + '\ndescription: ' + JSON.stringify(component.description) + '\n---\n\n';
        const target = component.kind === 'skill' ? 'skills/' + name + '/SKILL.md' : component.kind === 'command' ? 'commands/' + name + '.md' : component.kind === 'character' ? 'agents/' + name + '.md' : 'resources/' + name + '.md';
        await write(target, frontmatter + component.body + '\n');
      }
    }
    if (Object.keys(remote).length) await write('.mcp.json', JSON.stringify({ mcpServers: remote }, null, 2));
    return { root, dispose };
  } catch (error) {
    await dispose();
    throw error;
  }
}
