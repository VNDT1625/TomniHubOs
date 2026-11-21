/**
 * Fail-closed package-local validation and bridge dispatch for Tomny Blender Support.
 * Main's connector permission gate is mandatory BEFORE this entrypoint is invoked;
 * the authenticated Blender add-on MUST independently enforce operator/paths policy.
 */
import { BLENDER_TOOL_BY_NAME } from './catalog.mjs';

const LIMITS = Object.freeze({ payloadBytes: 65536, depth: 12, arrayLength: 5000 });
export class BlenderToolError extends Error {
  constructor(code, message) {
    super(message);
    this.name = 'BlenderToolError';
    this.code = code;
  }
}
const fail = (why) => {
  throw new BlenderToolError('BAD_REQUEST', why);
};
const record = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);
const isFiniteNumber = (value) => typeof value === 'number' && Number.isFinite(value);

/** Check the tool's static shape. The Blender bridge checks the live RNA types and security policy. */
export function checkShape(value, schema, depth = 0) {
  if (depth > LIMITS.depth) fail('Maximum argument depth exceeded');
  const allowedTypes = schema.type === undefined ? [] : Array.isArray(schema.type) ? schema.type : [schema.type];
  if (value === undefined) return;
  let type;
  if (value === null) type = 'null';
  else if (Array.isArray(value)) type = 'array';
  else if (record(value)) type = 'object';
  else type = typeof value;
  if (type === 'number' && Number.isInteger(value) && allowedTypes.includes('integer')) type = 'integer';
  if (allowedTypes.length && !allowedTypes.includes(type) && !(type === 'integer' && allowedTypes.includes('number')))
    fail('Wrong argument type');
  if ((type === 'number' || type === 'integer') && !isFiniteNumber(value)) fail('Nonfinite number');
  if (schema.enum !== undefined && !schema.enum.includes(value)) fail('Unexpected enum value');
  if (type === 'string') {
    if (schema.minLength !== undefined && value.length < schema.minLength) fail('String too short');
    if (schema.maxLength !== undefined && value.length > schema.maxLength) fail('String too long');
  }
  if (type === 'number' || type === 'integer') {
    if (schema.minimum !== undefined && value < schema.minimum) fail('Number below minimum');
    if (schema.maximum !== undefined && value > schema.maximum) fail('Number above maximum');
  }
  if (type === 'array') {
    if (value.length > Math.min(schema.maxItems ?? LIMITS.arrayLength, LIMITS.arrayLength)) fail('Too many items');
    for (const item of value) checkShape(item, schema.items ?? {}, depth + 1);
  }
  if (type === 'object') {
    const entries = Object.entries(value);
    if (entries.length > Math.min(schema.maxProperties ?? 256, 256)) fail('Too many keys');
    for (const key of schema.required ?? []) if (!Object.hasOwn(value, key)) fail('Required argument missing: ' + key);
    for (const [key, item] of entries) {
      if (key === '__proto__' || key === 'prototype' || key === 'constructor') fail('Reserved property name');
      const child = schema.properties?.[key];
      if (child === undefined && schema.additionalProperties === false) fail('Unknown argument: ' + key);
      if (child !== undefined) checkShape(item, child, depth + 1);
      else checkSafeJson(item, depth + 1);
    }
  }
}
/** Prevent oversized/deep unknown RNA argument values without interpreting them as code. */
function checkSafeJson(value, depth) {
  if (depth > LIMITS.depth) fail('Argument nesting exceeded');
  if (
    value === null ||
    (typeof value === 'string' && value.length <= LIMITS.payloadBytes) ||
    typeof value === 'boolean'
  )
    return;
  if (isFiniteNumber(value)) return;
  if (Array.isArray(value)) {
    if (value.length > LIMITS.arrayLength) fail('Too many array items');
    for (const item of value) checkSafeJson(item, depth + 1);
    return;
  }
  if (record(value)) {
    if (Object.keys(value).length > 256) fail('Too many keys');
    for (const [key, child] of Object.entries(value)) {
      if (['__proto__', 'constructor', 'prototype'].includes(key)) fail('Reserved key');
      checkSafeJson(child, depth + 1);
    }
    return;
  }
  fail('Invalid JSON argument');
}
export function validateBlenderCall(name, args) {
  const tool = BLENDER_TOOL_BY_NAME.get(name);
  if (!tool) throw new BlenderToolError('UNKNOWN_TOOL', 'Unknown Blender tool');
  if (!record(args)) fail('Tool arguments must be an object');
  checkSafeJson(args, 0);
  let bytes;
  try {
    bytes = Buffer.byteLength(JSON.stringify(args), 'utf8');
  } catch {
    fail('Invalid JSON arguments');
  }
  if (bytes > LIMITS.payloadBytes) fail('Tool request too large');
  checkShape(args, tool.inputSchema);
  if (name === 'ops_search' && !args.queries?.length && !args.select?.length)
    fail('ops_search needs select or queries');
  if (name === 'rna_describe' && !args.type && !args.path) fail('rna_describe needs type or path');
  if (name === 'batch') {
    if (args.steps.length === 0) fail('batch must contain steps');
    if (args.steps.some((step) => !BLENDER_TOOL_BY_NAME.has(step.name) || step.name === 'batch'))
      fail('Nested batch or unknown tool is not allowed');
  }
  return tool;
}
/**
 * Mandatory authorize callback accepts the EXACT tool + arguments, not merely its static risk class.
 * Missing authorization, a false verdict, a failed bridge or a missing handshake always fails closed.
 */
export async function dispatchBlenderTool(name, args, { authorize, callBridge } = {}) {
  const tool = validateBlenderCall(name, args);
  if (typeof authorize !== 'function' || typeof callBridge !== 'function')
    throw new BlenderToolError('POLICY_BLOCKED', 'Connector approval or bridge is unavailable');
  const verdict = await authorize({ name, risk: tool.risk, arguments: args });
  if (verdict !== true) throw new BlenderToolError('CONSENT_REQUIRED', 'Connector permission was not granted');
  return callBridge(name, args);
}
