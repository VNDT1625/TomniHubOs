/**
 * @license
 * Copyright 2025 Tomny (github.com/VNDT1625/OmniAgent)
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Slash modes (`/boost`, `/deep`, `/mermaid`, `/chart`, ...): a short word at the start of a message that
 * tells the assistant how to answer. The chat bubble keeps showing what the user typed; the model receives
 * the instruction in front of the user's request. Several modes can be combined: `/boost /chart compare ...`.
 *
 * Only the words in {@link SLASH_MODES} are modes. Everything else that starts with a slash, including
 * `/goal`, `/export` and `/repotopackage`, is left exactly as it was written.
 */

import { UI_THEME_GUIDE } from '../../ui/themeProposal';

export type SlashMode = Readonly<{
  /** The word after the slash, lower case. */
  name: string;
  /** One line for the command menu. */
  summary: string;
  /** What the assistant is told to do. */
  instruction: string;
}>;

const RENDER_NOTE =
  'The chat renders fenced blocks, so use them exactly as described and do not describe the picture in words instead.';

export const SLASH_MODES: readonly SlashMode[] = [
  {
    name: 'theme',
    summary: 'Customize Tomny appearance with a safe theme proposal',
    instruction:
      'Mode /theme: ' +
      UI_THEME_GUIDE +
      ' Use ui_guide and ui_customize if available, then present the returned tomny-theme block. Never edit application source or write configuration directly. Explain any unsupported request.',
  },
  {
    name: 'boost',
    summary: 'Think deeply: several viewpoints, challenge the plan, then answer',
    instruction:
      'Mode /boost: before answering, reason through the problem from at least three viewpoints, challenge your first plan, look for what could go wrong, and only then give the answer. State assumptions and the trade-offs you chose.',
  },
  {
    name: 'deep',
    summary: 'Extended reasoning for hard, multi-step problems',
    instruction:
      'Mode /deep: take as much reasoning as the problem needs. Break it into steps, verify each step, and show the key reasoning in the answer rather than only the conclusion.',
  },
  {
    name: 'fast',
    summary: 'Short, direct answer',
    instruction:
      'Mode /fast: answer in the fewest words that are still correct. No preamble, no recap. Give the answer first, then at most three lines of explanation if they are needed.',
  },
  {
    name: 'grill-me',
    summary: 'Interview me until the requirements are clear',
    instruction:
      'Mode /grill-me: do not start the task yet. Act as a demanding reviewer and ask the questions that remove ambiguity: goals, constraints, edge cases, risks and what "done" means. Ask at most five questions at a time, most important first, and wait for the answers.',
  },
  {
    name: 'architect',
    summary: 'Answer as a software architect',
    instruction:
      'Mode /architect: answer from the architecture point of view: boundaries, data flow, failure modes, coupling and how the design will change over time. Compare at least two options and recommend one with reasons.',
  },
  {
    name: 'review',
    summary: 'Strict code review',
    instruction:
      'Mode /review: review the code strictly for correctness bugs, security problems (injection, secrets, unsafe input), race conditions, resource leaks, missing tests and conventions. Report findings most severe first, each with the location and a concrete fix. If you find nothing, say what you checked.',
  },
  {
    name: 'fix',
    summary: 'Fix a bug and explain the root cause',
    instruction:
      'Mode /fix: find the root cause before changing anything: name the exact file, symbol and condition, and what was expected against what happened. Make the smallest change that fixes it, then say how to verify it.',
  },
  {
    name: 'refactor',
    summary: 'Refactor without changing behaviour',
    instruction:
      'Mode /refactor: improve structure, naming and duplication without changing behaviour. Keep public interfaces stable, change as little as possible, and explain how you know behaviour is unchanged.',
  },
  {
    name: 'test',
    summary: 'Write thorough tests',
    instruction:
      'Mode /test: write tests that fail without the change and pass with it. Cover the normal case, edge cases, error handling and one regression case. Name each test after the behaviour it protects.',
  },
  {
    name: 'teamwork',
    summary: 'Split the task into parallel workstreams, then integrate',
    instruction:
      'Mode /teamwork: split the task into at most three workstreams that can be done independently, each with its own goal, inputs, output and done-check. If your tools let you start sub-agents, give each workstream to one and run them in parallel; otherwise work through them one by one. Finish as the integrator: merge the results, resolve conflicts between them and verify the whole against the original request.',
  },
  {
    name: 'terminal',
    summary: 'Solve it with shell commands, shown before they run',
    instruction:
      'Mode /terminal: solve the request with shell commands. Before running anything, show each exact command and one line on what it changes. Run commands only through your own command tool so the normal approval applies; never chain a destructive command (delete, overwrite, force push, install system-wide) without stating it plainly first. After each command, report its real output in short; if one fails, stop and explain instead of guessing.',
  },
  {
    name: 'explain',
    summary: 'Explain step by step',
    instruction:
      'Mode /explain: explain step by step for someone new to the topic. Start from the big picture, define terms when they first appear, use one small concrete example, and end with the most common mistake.',
  },
  {
    name: 'vietnamese',
    summary: 'Answer entirely in Vietnamese',
    instruction:
      'Mode /vietnamese: write the whole answer in clear, natural Vietnamese. Keep code, commands and identifiers unchanged; translate comments and explanations.',
  },
  {
    name: 'visual',
    summary: 'Use rich interactive-looking cards, metrics, diagrams and tables where they improve clarity',
    instruction:
      'Mode /visual: answer in concise Markdown by default. When a visual grouping materially helps, include one fenced block whose language is tomni-ui with a JSON object: {"version":1,"title":"...","fallbackText":"Meaningful plain-text equivalent","blocks":[{"type":"metrics","items":[{"label":"...","value":"...","detail":"..."}]},{"type":"flow","steps":[{"title":"Start"},{"title":"Parallel work","parallel":["Read","Search","Map"]},{"title":"Result"}]}]}. Available block types: metrics (items label/value/detail), flow (2-8 steps with title, optional description and optional parallel string array), cards (items title/description/optional tag), feature-list (2-8 items title/description/optional icon, badge, tone), callouts (1-6 items title/body/tone), timeline (2-12 items title/description/when/tone), accordion (1-12 items title/body), tabs (2-6 tabs label/body), table (columns and rows arrays), gallery (host-appended verified images; never author a gallery block yourself, because the host attaches the sourced gallery automatically). For editorial numbered recommendations with meaningful explanations, prefer {type:"feature-list",items:[{title:"Display Mermaid",description:"Explain the improvement",icon:"workflow",badge:"Priority 1",tone:"success"},{title:"Document reader",description:"Explain why",icon:"book"}]} instead of cards; allowed icons workflow,list-tree,book,monitor,check,sparkles. Use badges sparingly, only for priority/status. Use ONLY verified/user-supplied public HTTPS image URLs and sources, no invented URLs. Use only supported fields, always supply fallbackText, and never include HTML, JS, privileged actions or invented data. Use chart or mermaid blocks for quantitative plots or complex graphs. If the renderer cannot show tomni-ui, the fallback text must still answer the user. Do not create decorative UI for simple answers.',
  },
  {
    name: 'showcase',
    summary: 'Trình diễn mọi kiểu trình bày hiện được TomniHubOS hỗ trợ',
    instruction:
      'Mode /showcase: Produce ONE comprehensive but compact Vietnamese display-system showcase in this answer. This is a visual renderer acceptance test, not a discussion of formats. Use clearly labeled sample data and render real blocks, not screenshots or hypothetical descriptions. Include: (1) Markdown h1/h2/h3, bold/italic/link, nested/checklist, quote and Markdown table; (2) TypeScript fenced code and diff fenced code; (3) inline/display LaTeX; (4) mermaid flowchart plus sequenceDiagram as two real mermaid fences; (5) a chart fence containing valid JSON {"type":"bar","labels":["A","B"],"series":[{"name":"Demo","data":[2,4]}]} and a second line/pie chart if space; (6) a tomni-ui JSON fence with version:1, title, fallbackText and blocks containing metrics, cards, feature-list; (7) another tomni-ui fence with callouts, timeline, accordion and tabs; (8) another tomni-ui fence with flow and table; (9) another tomni-ui fence with a two-slide lesson (one explanation, one optional quiz); (10) a video/knowledge block with real indexed YouTube/Vimeo id ONLY if video_search actually returns one (otherwise omit video), concept explanations, source URLs from research and follow-up prompts; a 2D motion-scene with two positioned nodes and two frames; a native motion block demonstrating abc input → a/b/c token split → token movement: {type:"motion",tokens:[{id:"whole",text:"abc"},{id:"a",text:"a"},{id:"b",text:"b"},{id:"c",text:"c"}],frames:[{title:"Input",slots:["whole",null,null]},{title:"Split",slots:["a","b","c"]},{title:"Shift",slots:[null,"a","b"]}]}; (11) a short fenced html standalone interactive mini demo only if the user explicitly asks to exercise sandbox previews; (12) a sourced real-image gallery only through the host, NEVER write gallery JSON or invent URLs; (13) a concluding status table separating components actually rendered from QuickView/file-specific or not-yet-supported layouts. Each tomni-ui spec must contain no more than 8 blocks, each block must use only the documented safe schema fields, and each sample description must be concise. Feature-list: {type:"feature-list",items:[{title:"...",description:"...",icon:"workflow",badge:"Ưu tiên 1",tone:"success"},{title:"...",description:"...",icon:"book"}]}. Callouts: {type:"callouts",items:[{title:"Tip",body:"...",tone:"info"}]}. Timeline: {type:"timeline",items:[{title:"A",description:"...",when:"Q1"},{title:"B",description:"...",when:"Q2"}]}. Accordion: {type:"accordion",items:[{title:"Chi tiết",body:"..."}]}. Tabs: {type:"tabs",tabs:[{label:"Tổng quan",body:"..."},{label:"Kỹ thuật",body:"..."}]}. Flow needs 2-8 steps; lesson needs 2-10 slides. Each cards, feature-list and table block is automatically switchable between Auto, Cards, Table and Read without requiring duplicate data; ask the user to exercise this display control in the completed demo and show each dataset only once. Show meaningful text fallbacks. Do not claim successful rendering or retrieved images without host evidence; if image sources are unavailable say so once, without rejecting the other demos. For the gallery demonstration, choose an illustrative real-world subject that fits the showcase (e.g. rocket launch) and proactively CALL image_search if this read-only tool is available, even when the user did not specify an image subject. The host independently verifies the sources and appends the gallery when available. Never demand a separately labeled image subject line or other magic trigger. Never fabricate unsupported UI components, external citations, or performance results.',
  },
  {
    name: 'motion',
    summary: 'Giải thích bằng chuyển động token và các bước thay đổi trạng thái',
    instruction:
      'Mode /motion: Explain the requested process using ONE safe native tomni-ui JSON fence, never HTML, iframe, custom CSS, JavaScript or SVG. Data contract: {"version":1,"title":"Tokenization abc","fallbackText":"abc được tách ra và các token di chuyển theo từng bước","blocks":[{"type":"motion","tokens":[{"id":"whole","text":"abc"},{"id":"a","text":"a","tone":"success"},{"id":"b","text":"b"},{"id":"c","text":"c"}],"frames":[{"title":"Input","description":"Chuỗi đầu vào","slots":["whole",null,null]},{"title":"Split","description":"Tách token","slots":["a","b","c"]},{"title":"Shift","description":"a di chuyển sang phải","slots":[null,"a","b"]}]}]}. Adapt the data to the actual process, with 1–12 unique stable token IDs (lowercase letters/digits/underscore/dash), 2–10 frames, each containing the same number of 2–8 slots and at least one token. IDs may appear once per frame and every token must appear at least once somewhere. The host animates position of stable tokens between frames and provides play, pause, next, previous, scrub, reduced-motion and readable text fallback. Do not invent external images, executable motion instructions, unsupported interactions or misleading claims about AI internals; if explaining actual LLM tokenization, explicitly state that the toy example is illustrative and real model tokens may span multiple characters.',
  },
  {
    name: 'lesson',
    summary: 'Create an interactive step-by-step lesson with optional answers',
    instruction:
      'Mode /lesson: output one fenced tomni-ui JSON object {"version":1,"title":"...","fallbackText":"...","blocks":[{"type":"lesson","slides":[{"title":"Bước 1","body":"Bài học **định dạng Markdown**","question":"Câu hỏi?","options":["A","B","C","D"],"correctIndex":1,"reveal":"Giải thích vì sao B đúng"},{"title":"Bước 2","body":"Giải thích","question":"Tự luận?","allowTextAnswer":true,"reveal":"Câu trả lời gợi ý"}]}]}. Use 2-10 slides. Each slide may instead be purely explanatory (only title/body and optional reveal). For multiple choice supply question, 2–4 strings in options and zero-based correctIndex. For a written answer use question and allowTextAnswer:true, never grade free text automatically. Markdown is rendered safely in the body and explanations. Keep the fallbackText complete and never emit executable HTML or privilege instructions.',
  },
  {
    name: 'mermaid',
    summary: 'Answer with a Mermaid diagram',
    instruction: `Mode /mermaid: include a Mermaid diagram that shows the structure or flow (flowchart, sequence, ER or state diagram, whichever fits). Put it in a fenced block whose language is mermaid, keep node labels short, and follow it with a few lines that explain how to read it. ${RENDER_NOTE}`,
  },
  {
    name: 'chart',
    summary: 'Answer with a chart',
    instruction: `Mode /chart: present the numbers as a chart in a fenced block whose language is chart, containing JSON like {"type":"bar","title":"...","unit":"","labels":["A","B"],"series":[{"name":"S","data":[1,2]}]}. type is bar, line, area or pie; for a pie you may write "data":[{"label":"A","value":1}] instead. Every series needs one number per label. Use only numbers you were given or can compute, and say where they come from. ${RENDER_NOTE}`,
  },
  {
    name: 'table',
    summary: 'Answer with a table',
    instruction:
      'Mode /table: present the answer as a Markdown table with a header row and one row per item, columns in the order the reader will compare them. Keep cells short and put any longer explanation after the table.',
  },
  {
    name: 'artifact',
    summary: 'Produce a standalone deliverable',
    instruction:
      'Mode /artifact: produce one self-contained deliverable (a document, a single-file HTML page, an SVG or a React component, whichever fits) in a single fenced block, complete enough to be saved and used as it is. Put a one-paragraph description before it and nothing essential after it.',
  },
  {
    name: 'guide-me',
    summary: 'Show me where it is in the app',
    instruction:
      'Mode /guide-me: the user wants to find a control in this app. Answer in one or two sentences, then add a fenced block whose language is spotlight and whose content is the id of the control, for example settings, notifications, search, chat-input, attach-file, super, pipeline, nav-home, nav-store, nav-history or nav-manager. The user presses the button it makes to see the control highlighted; never claim you changed anything.',
  },
];

const MODE_BY_NAME: ReadonlyMap<string, SlashMode> = new Map(SLASH_MODES.map((mode) => [mode.name, mode]));

/** `/word` on its own, as a whole leading token. */
const LEADING_TOKEN = /^\s*\/([a-z][a-z0-9-]*)(?=\s|$)/iu;

export type ExpandedSlashModes = Readonly<{
  /**
   * The text for the model: the instructions, then the message exactly as typed (mode words included, so a
   * later redaction of the typed text still finds it). Equal to the input when no mode applies.
   */
  text: string;
  /** The modes that were applied, in the order they were written. */
  applied: readonly string[];
  /** What the user asked once the mode words are removed. */
  request: string;
}>;

/**
 * Reads the modes at the start of a message and puts their instructions in front of the rest of the request.
 * A message that is only mode words has nothing to apply them to, so it is returned unchanged.
 */
export const expandSlashModes = (input: string): ExpandedSlashModes => {
  const applied: SlashMode[] = [];
  let rest = input;
  for (;;) {
    const match = LEADING_TOKEN.exec(rest);
    const mode = match ? MODE_BY_NAME.get(match[1].toLowerCase()) : undefined;
    if (!match || !mode) break;
    if (!applied.includes(mode)) applied.push(mode);
    rest = rest.slice(match[0].length);
  }
  const request = rest.trim();
  if (applied.length === 0 || request === '') return { text: input, applied: [], request: input.trim() };
  return {
    text: `${applied.map((mode) => mode.instruction).join('\n')}\n\n${input.trim()}`,
    applied: applied.map((mode) => mode.name),
    request,
  };
};

export const isSlashMode = (name: string): boolean => MODE_BY_NAME.has(name.toLowerCase());

/**
 * The hidden model text for a message that starts with modes. `modelInput` is what the app already prepared for
 * the model (it contains the typed text, possibly with extra directives around it); the mode words in it are
 * replaced by their instructions. Returns undefined when the message uses no mode, so callers keep what they had.
 */
export const applyModesToModelInput = (input: string, modelInput: string | undefined): string | undefined => {
  const expanded = expandSlashModes(input);
  if (expanded.applied.length === 0) return undefined;
  if (modelInput === undefined) return expanded.text;
  // A replacer function, so `$` sequences in the text are not read as replacement patterns.
  return modelInput.includes(input)
    ? modelInput.replace(input, () => expanded.text)
    : `${expanded.text}\n\n${modelInput}`;
};
