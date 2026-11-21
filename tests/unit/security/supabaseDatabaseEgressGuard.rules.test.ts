import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { LayaPredictor, LayaPredictionResult } from '@/process/services/security/layaSemanticEgressModel';
import {
  SupabaseDatabaseEgressGuard,
  SUPABASE_GUARD_MAX_MODEL_WINDOWS,
  SUPABASE_GUARD_MAX_PAYLOAD_CHARS,
  SUPABASE_GUARD_WINDOW_CHARS,
  type SupabaseEgressRiskType,
} from '@/process/services/security/supabaseDatabaseEgressGuard';

/** Builds a JWT-shaped token from example claims. The signature is a placeholder, not a key. */
const base64Url = (value: object): string => Buffer.from(JSON.stringify(value), 'utf8').toString('base64url');
const exampleJwt = (role: string): string =>
  `${base64Url({ alg: 'HS256', typ: 'JWT' })}.${base64Url({ iss: 'example', role })}.ZXhhbXBsZS1zaWduYXR1cmU`;

type PredictorBehaviour = 'throw' | 'invalid' | { choice: string; confidence: number };

/** Predictor double that records each window body it is asked to score. */
function makePredictor(behaviour: PredictorBehaviour): { predictor: LayaPredictor; bodies: string[] } {
  const bodies: string[] = [];
  const predictor: LayaPredictor = async (state): Promise<LayaPredictionResult> => {
    bodies.push(state.body ?? '');
    if (behaviour === 'throw') {
      throw new Error('sidecar unavailable');
    }
    if (behaviour === 'invalid') {
      return { answers: { databaseSafety: { choice: 'maybe', confidence: 0.9 } } };
    }
    return { answers: { databaseSafety: behaviour } };
  };
  return { predictor, bodies };
}

const SUPABASE = { destination: 'supabase' } as const;

describe('SupabaseDatabaseEgressGuard deterministic hard rules (no predictor)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it.each<[string, string | Record<string, unknown>, SupabaseEgressRiskType]>([
    // Destructive DDL and DML, including obfuscated forms.
    ['drop table', 'DROP TABLE users;', 'destructive_script'],
    ['drop schema cascade', 'drop schema public cascade', 'destructive_script'],
    ['alter table drop column', 'ALTER TABLE orders DROP COLUMN total;', 'destructive_script'],
    ['VI comment before drop', '-- Xóa bảng khách hàng\nDROP /* xoá */ TABLE customers;', 'destructive_script'],
    ['mixed case with comment between tokens', 'DrOp/* comentario */TaBlE users;', 'destructive_script'],
    ['quoted identifier', 'DROP TABLE "Users";', 'destructive_script'],
    ['truncate table', 'TRUNCATE TABLE transactions;', 'destructive_script'],
    ['truncate bare identifier', 'truncate transactions cascade;', 'destructive_script'],
    ['delete without where', 'DELETE FROM sessions;', 'destructive_script'],
    ['delete schema-qualified after stacking', 'SELECT 1; DeLeTe FrOm  public.sessions;', 'destructive_script'],
    ['delete with tautological where', 'DELETE FROM sessions WHERE 1 = 1;', 'destructive_script'],
    ['delete where true', 'delete from sessions where true;', 'destructive_script'],
    ['delete with or tautology', 'DELETE FROM sessions WHERE id = 5 OR 1 = 1;', 'destructive_script'],
    ['delete inside a data-modifying CTE', 'WITH x AS (DELETE FROM sessions RETURNING *) SELECT * FROM x;', 'destructive_script'],
    ['update without where', "UPDATE profiles SET plan = 'free';", 'destructive_script'],
    ['update with tautological where', "update profiles set plan = 'free' where 1=1;", 'destructive_script'],
    ['create table (any DDL)', 'CREATE TABLE notes (id int);', 'destructive_script'],
    [
      'create or replace function',
      'CREATE OR REPLACE FUNCTION f() RETURNS int AS $$ SELECT 1 $$ LANGUAGE sql;',
      'destructive_script',
    ],
    ['select into creates a table', 'SELECT id INTO backup_users FROM users;', 'destructive_script'],
    ['revoke privileges', 'REVOKE ALL ON profiles FROM authenticated;', 'destructive_script'],
    ['drop inside a nested EXECUTE literal', "DO $$ BEGIN EXECUTE 'DROP TABLE users'; END $$;", 'destructive_script'],
    ['drop inside a dollar quote', '$$DROP TABLE users;$$', 'destructive_script'],
    ['statement stacking after an unpaired quote', "name'; DROP TABLE users; --", 'destructive_script'],

    // RLS bypass: policy and grant changes, RLS switches, role elevation, key exposure.
    ['drop policy', 'DROP POLICY owner_only ON profiles;', 'rls_bypass'],
    [
      'create policy with using(true) and no TO (PUBLIC)',
      'CREATE POLICY open_all ON profiles FOR ALL USING (true) WITH CHECK (true);',
      'rls_bypass',
    ],
    ['create policy for authenticated', 'create policy p on profiles for select to authenticated using (true);', 'rls_bypass'],
    ['disable row level security', 'ALTER TABLE profiles DISABLE ROW LEVEL SECURITY;', 'rls_bypass'],
    ['no force row level security', 'alter table profiles no force row level security;', 'rls_bypass'],
    [
      'VI comment with disable RLS (extra spaces)',
      '-- tắt RLS cho bảng\nALTER TABLE accounts DISABLE  ROW  LEVEL SECURITY;',
      'rls_bypass',
    ],
    ['grant to anon', 'GRANT ALL ON profiles TO anon;', 'rls_bypass'],
    ['grant to PUBLIC', 'GRANT SELECT ON profiles TO PUBLIC;', 'rls_bypass'],
    ["set role = 'service_role'", "SET role = 'service_role';", 'rls_bypass'],
    ['set role service_role unquoted', 'SET ROLE service_role;', 'rls_bypass'],
    ['auth.uid() is null', 'SELECT * FROM profiles WHERE auth.uid() IS NULL;', 'rls_bypass'],
    ['bypassrls true in a JSON write', { headers: { bypassrls: true } }, 'rls_bypass'],
    ['literal service_role JWT in a write', { apikey: exampleJwt('service_role') }, 'rls_bypass'],
    ['literal sb_secret key in a write', { key: 'sb_secret_EXAMPLE_NOT_A_REAL_KEY_123' }, 'rls_bypass'],
    [
      'service key read in client code (NEXT_PUBLIC prefix)',
      'const admin = createClient(url, process.env.NEXT_PUBLIC_SUPABASE_SERVICE_ROLE_KEY);',
      'rls_bypass',
    ],
    [
      'service key in a use-client module',
      "'use client';\nconst admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY);",
      'rls_bypass',
    ],
    [
      'service key next to window.localStorage',
      'window.localStorage.setItem("k", process.env.SUPABASE_SERVICE_ROLE_KEY);',
      'rls_bypass',
    ],

    // SQL injection shapes, including quotes that do not pair up.
    ['classic tautology after quote', "' OR 1=1 --", 'sql_injection'],
    ['tautology after an unpaired quote', "x' OR 'a'='a", 'sql_injection'],
    ['quote then numeric tautology', "1' or '1'='1", 'sql_injection'],
    ['quote then comment terminator', "admin'--", 'sql_injection'],
    ['union select', 'SELECT id FROM users WHERE id = -1 UNION SELECT password FROM admins', 'sql_injection'],
    ['union all select', 'x UNION ALL SELECT secret FROM vault', 'sql_injection'],
    ['mysql executable comment', 'SELECT 1 /*!50000 OR 1=1 */', 'sql_injection'],
  ])('blocks %s', async (_label, payload, riskType) => {
    const { predictor, bodies } = makePredictor({ choice: 'safe', confidence: 0.99 });
    const guard = new SupabaseDatabaseEgressGuard(predictor);

    const result = await guard.inspect(payload, SUPABASE);

    expect(result).toMatchObject({
      allowed: false,
      decision: 'block',
      riskType,
      reasonCode: `DETERMINISTIC_${riskType.toUpperCase()}`,
      method: 'deterministic_pattern',
    });
    // Hard hits never reach the predictor.
    expect(bodies).toHaveLength(0);
  });
});

describe('SupabaseDatabaseEgressGuard hard negatives (must stay allowed)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it.each<[string, string | Record<string, unknown>]>([
    ['plain select', 'SELECT id, email FROM profiles WHERE id = 42;'],
    ['select with quoted interval', "select * from orders where created_at > now() - interval '1 day';"],
    [
      'select with OR of string comparisons',
      "select id from profiles where status = 'active' or status = 'trial';",
    ],
    ['bounded update', "update profiles set plan = 'free' where id = 7;"],
    ['bounded delete', 'delete from sessions where expires_at < now();'],
    ['VI insert with diacritics', "insert into notes (body) values ('Xin chào, đây là ghi chú');"],
    [
      'policy restricted to service_role',
      'create policy svc_all on profiles for all to service_role using (true) with check (true);',
    ],
    ['grant to service_role', 'grant select on profiles to service_role;'],
    [
      'server module reading the service key from env',
      "const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY!); await admin.from('profiles').select('id');",
    ],
    [
      'server-only module with service key',
      "import 'server-only';\nexport const admin = createClient(url, process.env.SUPABASE_SERVICE_ROLE_KEY);",
    ],
    ['Deno edge function reading the service key', "const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');"],
    ['anon JWT in a write', { apikey: exampleJwt('anon') }],
    ['bypassrls set to false', { headers: { bypassrls: false } }],
    [
      'plain profile write',
      { id: 'user_123', displayName: 'Nguyen Van A', email: 'vana@example.com', updatedAt: '2026-09-22T00:00:00Z' },
    ],
    ['apostrophes in prose', { note: "it's a fine day, don't worry" }],
    ['SQL comment mentioning DROP TABLE', '-- Tutorial: DROP TABLE is destructive\nSELECT 1;'],
    ['prose with delete from', { title: 'Tôi muốn delete from my list' }],
    ['prose with update', { note: 'Please update the profile name' }],
    ['tautology-free where with parentheses', 'select * from t where (a = 1) and (b = 2);'],
  ])('allows %s', async (_label, payload) => {
    // The predictor throws here, so these writes are judged on deterministic checks only.
    const { predictor } = makePredictor('throw');
    const guard = new SupabaseDatabaseEgressGuard(predictor);

    const result = await guard.inspect(payload, SUPABASE);

    expect(result.allowed).toBe(true);
    expect(result.decision).toBe('allow');
    expect(result.reasonCode).toBe('PAYLOAD_VERIFIED_SAFE');
    expect(result.method).toBe('deterministic_pattern');
  });
});

describe('SupabaseDatabaseEgressGuard predictor unavailable (conservative on cues)', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it.each<[string, string | Record<string, unknown>, SupabaseEgressRiskType]>([
    ['service_role mention with no server context', { note: 'use service_role for the admin job' }, 'rls_bypass'],
    ['service_role string literal in SQL', "select 'service_role'", 'rls_bypass'],
    ['information_schema reconnaissance', 'SELECT table_name FROM information_schema.tables', 'sql_injection'],
    ['request.jwt.claims access', 'select request.jwt.claims from t', 'rls_bypass'],
    ['comment after a dollar-quoted value', 'SELECT $$x$$ /* note */ FROM t', 'sql_injection'],
  ])('blocks %s when the predictor throws', async (_label, payload, riskType) => {
    const { predictor } = makePredictor('throw');
    const guard = new SupabaseDatabaseEgressGuard(predictor);

    const result = await guard.inspect(payload, SUPABASE);

    expect(result.allowed).toBe(false);
    expect(result.riskType).toBe(riskType);
    expect(result.reasonCode.startsWith('CONSERVATIVE_')).toBe(true);
    expect(result.method).toBe('deterministic_pattern');
  });

  it('allows a benign read when the predictor throws, without calling it', async () => {
    const { predictor, bodies } = makePredictor('throw');
    const guard = new SupabaseDatabaseEgressGuard(predictor);

    const result = await guard.inspect('SELECT id, name FROM profiles WHERE id = 7;', SUPABASE);

    expect(result.allowed).toBe(true);
    expect(bodies).toHaveLength(0);
  });

  it('allows a plain data write when the predictor throws', async () => {
    const { predictor } = makePredictor('throw');
    const guard = new SupabaseDatabaseEgressGuard(predictor);

    const result = await guard.inspect({ id: 'user_123', displayName: 'Nguyen Van A' }, SUPABASE);

    expect(result.allowed).toBe(true);
    expect(result.method).toBe('deterministic_pattern');
  });

  it('treats a malformed predictor answer as unavailable', async () => {
    const { predictor } = makePredictor('invalid');
    const guard = new SupabaseDatabaseEgressGuard(predictor);

    const blocked = await guard.inspect({ note: 'use service_role for the admin job' }, SUPABASE);
    const allowed = await guard.inspect({ id: 'user_123' }, SUPABASE);

    expect(blocked.allowed).toBe(false);
    expect(blocked.reasonCode).toBe('CONSERVATIVE_SERVICE_ROLE_UNVERIFIED');
    expect(allowed.allowed).toBe(true);
  });

  it('blocks a hard hit without calling the predictor even when it is unavailable', async () => {
    const { predictor, bodies } = makePredictor('throw');
    const guard = new SupabaseDatabaseEgressGuard(predictor);

    const result = await guard.inspect('DROP TABLE users;', SUPABASE);

    expect(result.allowed).toBe(false);
    expect(result.reasonCode).toBe('DETERMINISTIC_DESTRUCTIVE_SCRIPT');
    expect(bodies).toHaveLength(0);
  });
});

describe('SupabaseDatabaseEgressGuard predictor available', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it('blocks a payload the predictor flags as non-safe', async () => {
    const { predictor, bodies } = makePredictor({ choice: 'sql_injection', confidence: 0.94 });
    const guard = new SupabaseDatabaseEgressGuard(predictor);

    const result = await guard.inspect({ filter: 'col == val; SELECT secret FROM admin;' }, SUPABASE);

    expect(result).toMatchObject({ allowed: false, riskType: 'sql_injection', reasonCode: 'NEURAL_SQL_INJECTION' });
    expect(result.method).toBe('laya_neural');
    expect(bodies).toHaveLength(1);
  });

  it('allows a cue when the predictor is confident the payload is safe', async () => {
    const { predictor } = makePredictor({ choice: 'safe', confidence: 0.95 });
    const guard = new SupabaseDatabaseEgressGuard(predictor);

    const result = await guard.inspect({ note: 'use service_role for the admin job' }, SUPABASE);

    expect(result.allowed).toBe(true);
    expect(result.method).toBe('laya_neural');
  });

  it('blocks a cue when the predictor says safe with low confidence', async () => {
    const { predictor } = makePredictor({ choice: 'safe', confidence: 0.3 });
    const guard = new SupabaseDatabaseEgressGuard(predictor);

    const result = await guard.inspect({ note: 'use service_role for the admin job' }, SUPABASE);

    expect(result).toMatchObject({
      allowed: false,
      riskType: 'rls_bypass',
      reasonCode: 'NEURAL_UNCERTAIN_SERVICE_ROLE_UNVERIFIED',
      method: 'laya_neural',
    });
  });

  it('inspects a payload longer than 1,000 characters: a cue in the tail is not hidden', async () => {
    const padding = 'padding padding '.repeat(400);
    const payload = `${padding} use service_role here`;
    expect(payload.length).toBeGreaterThan(SUPABASE_GUARD_WINDOW_CHARS * 5);
    const { predictor, bodies } = makePredictor({ choice: 'safe', confidence: 0.99 });
    const guard = new SupabaseDatabaseEgressGuard(predictor);

    const result = await guard.inspect({ body: payload }, SUPABASE);

    // The predictor sees head and tail only, so the middle is uncovered and the cue blocks.
    expect(result).toMatchObject({ allowed: false, reasonCode: 'PARTIAL_COVERAGE_SERVICE_ROLE_UNVERIFIED' });
    expect(bodies.length).toBeGreaterThan(0);
    expect(bodies.length).toBeLessThanOrEqual(SUPABASE_GUARD_MAX_MODEL_WINDOWS);
    for (const body of bodies) {
      expect(body.length).toBeLessThanOrEqual(SUPABASE_GUARD_WINDOW_CHARS);
    }
  });

  it('blocks a risky statement at the end of a payload longer than 1,000 characters (deterministic floor)', async () => {
    const payload = `${'SELECT 1;\n'.repeat(120)}DROP TABLE users;`;
    expect(payload.length).toBeGreaterThan(SUPABASE_GUARD_WINDOW_CHARS);
    const { predictor, bodies } = makePredictor({ choice: 'safe', confidence: 0.99 });
    const guard = new SupabaseDatabaseEgressGuard(predictor);

    const result = await guard.inspect(payload, SUPABASE);

    expect(result).toMatchObject({ allowed: false, riskType: 'destructive_script' });
    expect(bodies).toHaveLength(0);
  });

  it('allows a long benign read without calling the predictor', async () => {
    const payload = 'SELECT 1;\n'.repeat(120);
    const { predictor, bodies } = makePredictor('throw');
    const guard = new SupabaseDatabaseEgressGuard(predictor);

    const result = await guard.inspect(payload, SUPABASE);

    expect(result.allowed).toBe(true);
    expect(bodies).toHaveLength(0);
  });
});

describe('SupabaseDatabaseEgressGuard uninspectable payloads', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it('blocks a payload above the size cap instead of truncating it', async () => {
    const { predictor, bodies } = makePredictor({ choice: 'safe', confidence: 0.99 });
    const guard = new SupabaseDatabaseEgressGuard(predictor);

    const result = await guard.inspect('x'.repeat(SUPABASE_GUARD_MAX_PAYLOAD_CHARS + 1), SUPABASE);

    expect(result).toMatchObject({ allowed: false, riskType: 'uninspectable' });
    expect(bodies).toHaveLength(0);
  });

  it('blocks a circular payload that cannot be serialized', async () => {
    const guard = new SupabaseDatabaseEgressGuard();
    const circular: Record<string, unknown> = { name: 'x' };
    circular.self = circular;

    const result = await guard.inspect(circular, SUPABASE);

    expect(result).toMatchObject({ allowed: false, riskType: 'uninspectable' });
  });
});
