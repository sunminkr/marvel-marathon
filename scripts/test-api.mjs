import assert from 'node:assert/strict';
const base = process.argv[2] || 'http://127.0.0.1:5173';
if (!/^http:\/\/(127\.0\.0\.1|localhost):\d+$/.test(base))
  throw new Error('This test only runs against the local preview.');
const signIn = async (name) => {
  const login = await fetch(base + '/dev/signin?as=' + name + '&return_to=/', {
    redirect: 'manual',
  });
  const value = login.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
  assert.ok(value, 'local development login cookie for ' + name);
  return value;
};
const cookie = await signIn('api-test');
const spoofed = await fetch(base + '/api/progress', { headers: { 'x-dev-user': 'api-test' } });
assert.equal(spoofed.status, 401, 'client-supplied identity header must be ignored');
const headers = { cookie, 'Content-Type': 'application/json', origin: base };
const read = async () => {
  const r = await fetch(base + '/api/progress', { headers: { cookie } });
  assert.equal(r.status, 200);
  return r.json();
};
const before = await read();
let written = false,
  newVersion = before.version;
try {
  const state = structuredClone(before.state);
  state.current = { unitId: 'movie-3', seconds: 735 };
  state.offsets['movie-3'] = 735;
  state.rate = 1.5;
  const write = await fetch(base + '/api/progress', {
    method: 'PUT',
    headers,
    body: JSON.stringify({ version: before.version, state }),
  });
  assert.equal(write.status, 200);
  newVersion = (await write.json()).version;
  written = true;
  const after = await read();
  assert.equal(after.state.current.unitId, 'movie-3');
  assert.equal(after.state.current.seconds, 735);
  assert.equal(after.state.rate, 1.5);
  assert.equal(after.version, newVersion);
  const stale = await fetch(base + '/api/progress', {
    method: 'PUT',
    headers,
    body: JSON.stringify({ version: before.version, state }),
  });
  assert.equal(stale.status, 409);
  const foreign = await fetch(base + '/api/progress', {
    method: 'PUT',
    headers: { ...headers, origin: 'https://unrelated.example' },
    body: JSON.stringify({ version: newVersion, state }),
  });
  assert.equal(foreign.status, 403);
  const anonymous = await fetch(base + '/api/progress');
  assert.equal(anonymous.status, 401);
  const other = await fetch(base + '/api/progress', {
    headers: { cookie: await signIn('api-test-other') },
  });
  assert.notEqual((await other.json()).state.current?.seconds, 735, 'progress is per account');
  const invalid = await fetch(base + '/api/progress', {
    method: 'PUT',
    headers,
    body: JSON.stringify({ version: newVersion, state: { ...state, rate: 0 } }),
  });
  assert.equal(invalid.status, 400);
  console.log(
    'PASS: account save/read, seconds and speed persistence, optimistic conflict, cross-origin rejection, anonymous and spoofed-header rejection, per-account isolation, invalid input rejection.',
  );
} finally {
  if (written) {
    const restored = await fetch(base + '/api/progress', {
      method: 'PUT',
      headers,
      body: JSON.stringify({ version: newVersion, state: before.state }),
    });
    assert.equal(restored.status, 200, 'restore original local profile');
    console.log('Original local profile restored.');
  }
}
