/** Host-owned, bounded numeric UI. No scripts, network or privileged actions. */
export type NumericControl = { id: string; label: string; kind: 'slider' | 'number' | 'select' | 'segmented' | 'switch'; initial: number; min: number; max: number; step: number; options?: { label: string; value: number }[] };
export type NumericExpr = number | { ref: string } | { op: 'add' | 'sub' | 'mul' | 'div' | 'min' | 'max'; args: [NumericExpr, NumericExpr] };
export type NumericOutput = { label: string; expr: NumericExpr; unit: string; tone: 'neutral' | 'info' | 'success' | 'warning' };
export type InteractiveSpec = { controls: NumericControl[]; outputs: NumericOutput[]; bar: boolean };
const obj = (v: unknown): Record<string, unknown> | null => v !== null && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
const txt = (v: unknown, max = 120): v is string => typeof v === 'string' && v.trim().length > 0 && v.length <= max;
const num = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && Math.abs(v) <= 1e12;
const id = (v: unknown): v is string => typeof v === 'string' && /^[a-z][a-z0-9_]{0,31}$/.test(v);
const ops = ['add','sub','mul','div','min','max'] as const;
function parseExpr(v: unknown, ids: Set<string>, depth = 0): NumericExpr | null {
  if (depth > 5) return null;
  if (num(v)) return v;
  const o = obj(v);
  if (!o) return null;
  if (id(o.ref) && ids.has(o.ref)) return {ref:o.ref};
  const op = ops.find(x => x === o.op);
  if (!op || !Array.isArray(o.args) || o.args.length !== 2) return null;
  const a = parseExpr(o.args[0], ids, depth+1), b = parseExpr(o.args[1], ids, depth+1);
  return a === null || b === null ? null : {op,args:[a,b]};
}
export function parseInteractiveSpec(raw: unknown): InteractiveSpec | null {
  const o = obj(raw);
  if (!o || !Array.isArray(o.controls) || o.controls.length < 1 || o.controls.length > 8 || !Array.isArray(o.outputs) || o.outputs.length < 1 || o.outputs.length > 8) return null;
  const ids = new Set<string>(), controls: NumericControl[] = [], outputs: NumericOutput[] = [];
  for (const rawControl of o.controls) {
    const c = obj(rawControl);
    if (!c || !id(c.id) || ids.has(c.id) || !txt(c.label) || !num(c.initial)) return null;
    const kind = c.kind;
    if (kind !== 'slider' && kind !== 'number' && kind !== 'select' && kind !== 'segmented' && kind !== 'switch') return null;
    let min = c.min, max = c.max, step = c.step;
    let options: NumericControl['options'];
    if (kind === 'switch') { min = 0; max = 1; step = 1; }
    if (kind === 'select' || kind === 'segmented') {
      if (!Array.isArray(c.options) || c.options.length < 2 || c.options.length > (kind === 'segmented' ? 5 : 12)) return null;
      options = [];
      for (const rawOption of c.options) {
        const p = obj(rawOption);
        if (!p || !txt(p.label) || !num(p.value) || options.some(x => x.value === p.value)) return null;
        options.push({label:p.label,value:p.value});
      }
      if (!options.some(x => x.value === c.initial)) return null;
      min = Math.min(...options.map(x=>x.value)); max = Math.max(...options.map(x=>x.value)); step = 1;
    }
    if (!num(min) || !num(max) || !num(step) || min >= max || step <= 0 || c.initial < min || c.initial > max) return null;
    if (kind === 'switch' && c.initial !== 0 && c.initial !== 1) return null;
    if (kind !== 'select' && kind !== 'segmented' && Math.abs((c.initial-min)/step - Math.round((c.initial-min)/step)) > 1e-7) return null;
    ids.add(c.id);
    controls.push({id:c.id,label:c.label,kind,initial:c.initial,min,max,step,...(options?{options}:{})});
  }
  for (const rawOutput of o.outputs) {
    const p = obj(rawOutput);
    if (!p || !txt(p.label)) return null;
    const expr = parseExpr(p.expr, ids);
    if (expr === null) return null;
    const unit = p.unit === undefined ? '' : p.unit;
    if (typeof unit !== 'string' || unit.length > 24) return null;
    const tone = p.tone === 'info' || p.tone === 'success' || p.tone === 'warning' ? p.tone : 'neutral';
    outputs.push({label:p.label,expr,unit,tone});
  }
  if (o.bar === true && new Set(outputs.map(p => p.unit)).size !== 1) return null;
  return {controls,outputs,bar:o.bar === true};
}
export function evaluateNumeric(expr: NumericExpr, values: Readonly<Record<string,number>>): number | null {
  if (typeof expr === 'number') return expr;
  if ('ref' in expr) return num(values[expr.ref]) ? values[expr.ref] : null;
  const a = evaluateNumeric(expr.args[0],values), b = evaluateNumeric(expr.args[1],values);
  if (a === null || b === null || (expr.op === 'div' && b === 0)) return null;
  const result = expr.op === 'add' ? a+b : expr.op === 'sub' ? a-b : expr.op === 'mul' ? a*b : expr.op === 'div' ? a/b : expr.op === 'min' ? Math.min(a,b) : Math.max(a,b);
  return num(result) ? result : null;
}
