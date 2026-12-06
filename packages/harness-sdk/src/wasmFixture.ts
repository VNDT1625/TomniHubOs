/** Small self-contained Wasm fixture builder for deterministic integration tests.
 * This is not a compiler for user code; production modules can be built by any
 * compiler targeting the zero-import wasm-json-v1 ABI.
 */
const leb = (n: number): number[] => {
  const out: number[] = [];
  do { const b = n & 127; n >>>= 7; out.push(b | (n ? 128 : 0)); } while (n);
  return out;
};
const sleb = (n: number): number[] => {
  const out: number[] = [];
  let more = true;
  while (more) { const b = n & 127; n >>= 7; more = !((n === 0 && !(b & 64)) || (n === -1 && !!(b & 64))); out.push(b | (more ? 128 : 0)); }
  return out;
};
const section = (id: number, payload: number[]) => [id, ...leb(payload.length), ...payload];
const name = (s: string) => { const bytes = [...new TextEncoder().encode(s)]; return [...leb(bytes.length), ...bytes]; };
const i32 = (n: number) => [0x41, ...sleb(n)];
const body = (code: number[]) => { const b = [0, ...code, 0x0b]; return [...leb(b.length), ...b]; };
export function wasmFixture(actions: readonly unknown[], infinite = false): string {
  if (!actions.length || actions.length > 12) throw Error('Fixture action count');
  const data = actions.map(a => [...new TextEncoder().encode(JSON.stringify(a))]);
  const offsets: number[] = []; let offset = 8192;
  for (const item of data) { offsets.push(offset); offset += item.length; }
  if (offset > 32768) throw Error('Fixture data limit');
  // Each call advances a private global; select a pointer/length from that index.
  const select = (values: number[]): number[] => {
    const out: number[] = [];
    for (let i = 0; i < values.length - 1; i++) out.push(0x23,0,...i32(i + 1),0x46,0x04,0x7f,...i32(values[i]),0x05);
    out.push(...i32(values.at(-1)!));
    for (let i = 0; i < values.length - 1; i++) out.push(0x0b);
    return out;
  };
  const invoke = infinite ? [0x03,0x40,0x0c,0,0x0b,...i32(0)] : [0x23,0,...i32(1),0x6a,0x24,0,...select(offsets)];
  const result = [
    0,97,115,109,1,0,0,0,
    ...section(1,[3,0x60,1,0x7f,1,0x7f,0x60,2,0x7f,0x7f,1,0x7f,0x60,0,1,0x7f]),
    ...section(3,[3,0,1,2]),
    ...section(5,[1,1,8,8]),
    ...section(6,[1,0x7f,1,...i32(0),0x0b]),
    ...section(7,[4,...name('memory'),2,0,...name('alloc'),0,0,...name('invoke'),0,1,...name('result_len'),0,2]),
    ...section(10,[3,...body(i32(65536)),...body(invoke),...body(select(data.map(a=>a.length)))]),
    ...section(11,[...leb(data.length),...data.flatMap((bytes,i)=>[0,...i32(offsets[i]),0x0b,...leb(bytes.length),...bytes])]),
  ];
  return Buffer.from(result).toString('base64');
}
