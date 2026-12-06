// Reuse only existing, vendored provider artwork. Vite bundles these assets; no remote image fetch.
import openai from '../../../../../../vendor/model-gateway-engine/public/providers/openai.png';
import codex from '../../../../../../vendor/model-gateway-engine/public/providers/codex.png';
import cline from '../../../../../../vendor/model-gateway-engine/public/providers/cline.png';
import openrouter from '../../../../../../vendor/model-gateway-engine/public/providers/openrouter.png';
import claude from '../../../../../../vendor/model-gateway-engine/public/providers/claude.png';
import clinepass from '../../../../../../vendor/model-gateway-engine/public/providers/clinepass.png';
import github from '../../../../../../vendor/model-gateway-engine/public/providers/github.png';
import gitlab from '../../../../../../vendor/model-gateway-engine/public/providers/gitlab.png';
import gemini from '../../../../../../vendor/model-gateway-engine/public/providers/gemini.png';
import vertex from '../../../../../../vendor/model-gateway-engine/public/providers/vertex.png';
import xai from '../../../../../../vendor/model-gateway-engine/public/providers/xai.png';
import grok_cli from '../../../../../../vendor/model-gateway-engine/public/providers/grok-cli.png';
import kimi_coding from '../../../../../../vendor/model-gateway-engine/public/providers/kimi-coding.png';
import kilocode from '../../../../../../vendor/model-gateway-engine/public/providers/kilocode.png';
import muse from '../../../../../../vendor/model-gateway-engine/public/providers/muse.png';
import minimax_cn from '../../../../../../vendor/model-gateway-engine/public/providers/minimax-cn.png';
import minimax from '../../../../../../vendor/model-gateway-engine/public/providers/minimax.png';
import nous from '../../../../../../vendor/model-gateway-engine/public/providers/nous.png';
import glm from '../../../../../../vendor/model-gateway-engine/public/providers/glm.png';
import iflow from '../../../../../../vendor/model-gateway-engine/public/providers/iflow.png';
import kimchi from '../../../../../../vendor/model-gateway-engine/public/providers/kimchi.png';
import codebuddy_cn from '../../../../../../vendor/model-gateway-engine/public/providers/codebuddy-cn.png';
import codebuddy_intl from '../../../../../../vendor/model-gateway-engine/public/providers/codebuddy-intl.png';

export const OAUTH_PROVIDER_LOGOS: Readonly<Record<string, string>> = {
  chatgpt: openai,
  codex: codex,
  cline: cline,
  openrouter: openrouter,
  claude: claude,
  clinepass: clinepass,
  github: github,
  gitlab: gitlab,
  'gemini-api': gemini,
  'vertex-ai': vertex,
  xai: xai,
  'grok-cli': grok_cli,
  kimi: kimi_coding,
  kilocode: kilocode,
  muse: muse,
  'minimax-code': minimax_cn,
  'minimax-code-global': minimax,
  nous: nous,
  glm: glm,
  iflow: iflow,
  kimchi: kimchi,
  'codebuddy-cn': codebuddy_cn,
  'codebuddy-intl': codebuddy_intl,
};
