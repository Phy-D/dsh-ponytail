const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { makeCtx, createMemoryStorage, withIsolatedConfig, waitFor } = require('./dsh-helpers.js');

const moduleUrl = pathToFileURL(path.join(__dirname, '..', 'dsh', 'index.mjs')).href;
const load = () => import(moduleUrl);
const DOMAIN = 'ponytail_session_modes';
function sectionText(section, session) {
  return section.text({ agent: { session } });
}

async function startPlugin(storage, options = {}) {
  const { apply } = await load();
  const mock = makeCtx({
    storageDomain: options.facility ?? storage.createFacility(),
    ...options,
  });
  await apply(mock.ctx, options.config ?? {});
  return {
    ...mock,
    section: mock.sections.get('ponytail:instructions'),
    command: mock.commands.get('ponytail'),
    async set(session, rawInput) {
      return mock.commands.get('ponytail').handler({ agent: { session }, rawInput });
    },
    async status(session) {
      return mock.commands.get('ponytail').handler({ agent: { session }, rawInput: 'status' });
    },
  };
}

function assertMode(app, session, mode) {
  const text = sectionText(app.section, session);
  if (mode === 'off') {
    assert.equal(text, '', `expected ${session.id} to be off`);
    return;
  }
  assert.match(text, new RegExp(`level: ${mode}\\b`), `expected ${session.id} to be ${mode}`);
  assert.match(text, new RegExp(`\\*\\*${mode}\\*\\*`), `expected ${session.id} instructions for ${mode}`);
}

test('sessions A=full, B=ultra, C=default stay independent across hot reload and restart', async () => {
  await withIsolatedConfig(async () => {
    const storage = await createMemoryStorage();
    const facility = storage.createFacility();
    const A = { id: 'session-a' };
    const B = { id: 'session-b' };
    const C = { id: 'session-c' };
    const D = { id: 'session-d' };

    let app = await startPlugin(storage, { facility });
    assert.equal(sectionText(app.section, C), '', 'new sessions start off');
    await app.set(A, 'full');
    await app.set(B, 'ultra');
    assertMode(app, A, 'full');
    assertMode(app, B, 'ultra');
    assertMode(app, C, 'off');
    assert.deepEqual(Object.keys(storage.records(DOMAIN)).sort(), ['session-a', 'session-b']);
    assert.deepEqual(storage.records(DOMAIN), {
      'session-a': { mode: 'full' },
      'session-b': { mode: 'ultra' },
    });
    await app.disposeAll();

    // Hot reload: the storageDomain service instance stays alive.
    app = await startPlugin(storage, { facility });
    assertMode(app, A, 'full');
    assertMode(app, B, 'ultra');
    assertMode(app, C, 'off');
    assertMode(app, D, 'off');
    assert.equal((await app.status(A)).text, 'Ponytail: current full (session override) • default off • session override: full');
    assert.equal((await app.status(B)).text, 'Ponytail: current ultra (session override) • default off • session override: ultra');
    assert.equal((await app.status(C)).text, 'Ponytail: current off (inherited) • default off • session override: none');
    assert.equal((await app.status(D)).text, 'Ponytail: current off (inherited) • default off • session override: none');

    // Hot reload keeps session ids and modes; notifications are not duplicated.
    assert.equal(app.sections.size, 1);
    assert.equal(app.commands.size, 1);
    assert.equal(app.skills.size, 7);
    assert.equal((app.listeners.get('session/event') ?? []).length, 1);
    await app.disposeAll();

    // Process restart: new storageDomain instance over the same durable storage.
    app = await startPlugin(storage, { facility: storage.createFacility() });
    assertMode(app, A, 'full');
    assertMode(app, B, 'ultra');
    assertMode(app, C, 'off');
    assertMode(app, D, 'off');
    assert.deepEqual(storage.records(DOMAIN), {
      'session-a': { mode: 'full' },
      'session-b': { mode: 'ultra' },
    });
    const E = { id: 'session-e' };
    assertMode(app, E, 'off');
    assert.equal((await app.status(E)).text, 'Ponytail: current off (inherited) • default off • session override: none');
    await app.disposeAll();
  });
});

test('default changes keep explicit session modes; unset sessions inherit the new default', async () => {
  await withIsolatedConfig(async () => {
    const storage = await createMemoryStorage();
    let app = await startPlugin(storage);
    const A = { id: 'session-a' };
    const B = { id: 'session-b' };
    const C = { id: 'session-c' };
    const D = { id: 'session-d' };
    const E = { id: 'session-e' };

    await app.set(A, 'full');
    await app.set(B, 'ultra');
    await app.set(D, 'off');
    assert.equal(D.id && storage.records(DOMAIN)['session-d'].mode, 'off');
    assert.equal((await app.set(C, 'default lite')).kind, 'success');

    assertMode(app, A, 'full');
    assertMode(app, B, 'ultra');
    assertMode(app, D, 'off');
    assertMode(app, C, 'lite');
    assertMode(app, E, 'lite');
    assert.equal((await app.status(A)).text, 'Ponytail: current full (session override) • default lite • session override: full');
    assert.equal((await app.status(D)).text, 'Ponytail: current off (session override) • default lite • session override: off');
    assert.equal((await app.status(C)).text, 'Ponytail: current lite (inherited) • default lite • session override: none');

    await app.disposeAll();
    app = await startPlugin(storage, { facility: storage.createFacility() });
    assertMode(app, A, 'full');
    assertMode(app, B, 'ultra');
    assertMode(app, D, 'off');
    assertMode(app, C, 'lite');
    assertMode(app, E, 'lite');
    assert.deepEqual(storage.records(DOMAIN), {
      'session-a': { mode: 'full' },
      'session-b': { mode: 'ultra' },
      'session-d': { mode: 'off' },
    });

    await app.set(A, 'reset');
    assertMode(app, A, 'lite');
    assert.equal((await app.status(A)).text, 'Ponytail: current lite (inherited) • default lite • session override: none');
    await app.set(C, 'default ultra');
    assertMode(app, A, 'ultra');
    assertMode(app, B, 'ultra');
    assertMode(app, D, 'off');
    assertMode(app, C, 'ultra');
    assert.equal((await app.status(A)).text, 'Ponytail: current ultra (inherited) • default ultra • session override: none');
    assert.equal((await app.status(D)).text, 'Ponytail: current off (session override) • default ultra • session override: off');
    await app.disposeAll();
  });
});

test('reset clears only the target session override, including explicit off', async () => {
  await withIsolatedConfig(async () => {
    const storage = await createMemoryStorage();
    const app = await startPlugin(storage);
    const A = { id: 'session-a' };
    const B = { id: 'session-b' };
    const D = { id: 'session-d' };
    const C = { id: 'session-c' };

    await app.set(A, 'full');
    await app.set(B, 'ultra');
    await app.set(D, 'off');
    await app.set(C, 'default lite');

    let result = await app.set(A, 'reset');
    assert.deepEqual(result, {
      kind: 'success',
      text: 'Ponytail session override cleared; current mode lite (inherited from default).',
    });
    assertMode(app, A, 'lite');
    assertMode(app, B, 'ultra');
    assertMode(app, D, 'off');
    assert.deepEqual(Object.keys(storage.records(DOMAIN)).sort(), ['session-b', 'session-d']);

    result = await app.set(D, 'reset');
    assert.equal(result.text, 'Ponytail session override cleared; current mode lite (inherited from default).');
    assertMode(app, D, 'lite');
    assert.deepEqual(Object.keys(storage.records(DOMAIN)), ['session-b']);
    assert.equal((await app.status(A)).text, 'Ponytail: current lite (inherited) • default lite • session override: none');
    assert.equal((await app.status(B)).text, 'Ponytail: current ultra (session override) • default lite • session override: ultra');
    assert.equal((await app.status(C)).text, 'Ponytail: current lite (inherited) • default lite • session override: none');
    await app.disposeAll();
  });
});

test('concurrent writes are serialized by the storage domain and settle on the last request', async () => {
  await withIsolatedConfig(async () => {
    const storage = await createMemoryStorage();
    storage.faults.putDelayMs = 5;
    const app = await startPlugin(storage);
    const A = { id: 'session-a' };
    const B = { id: 'session-b' };

    const writes = await Promise.all([
      app.set(A, 'full'),
      app.set(B, 'ultra'),
      app.set(A, 'ultra'),
      app.set(A, 'lite'),
      app.set(A, 'full'),
    ]);
    assert.ok(writes.every((result) => result.kind === 'success'));
    assert.deepEqual(storage.records(DOMAIN), {
      'session-a': { mode: 'full' },
      'session-b': { mode: 'ultra' },
    });
    assertMode(app, A, 'full');
    assertMode(app, B, 'ultra');

    const [setResult, resetResult] = await Promise.all([app.set(A, 'ultra'), app.set(A, 'reset')]);
    assert.equal(setResult.kind, 'success');
    assert.equal(resetResult.kind, 'success');
    assert.equal(storage.records(DOMAIN)['session-a'], undefined);
    assertMode(app, A, 'off');
    assertMode(app, B, 'ultra');
    await app.disposeAll();
  });
});

test('storage write, delete, and deactivation failures are reported without corrupting the mode', async () => {
  await withIsolatedConfig(async () => {
    const storage = await createMemoryStorage();
    const app = await startPlugin(storage);
    const A = { id: 'session-a' };
    await app.set(A, 'full');

    storage.faults.failPut = new Error('disk full');
    let result = await app.set(A, 'ultra');
    assert.equal(result.kind, 'error');
    assert.match(result.text, /disk full/);
    assert.deepEqual(storage.records(DOMAIN)['session-a'], { mode: 'full' });
    assertMode(app, A, 'full');

    storage.faults.failDelete = new Error('delete denied');
    result = await app.set(A, 'reset');
    assert.equal(result.kind, 'error');
    assert.match(result.text, /delete denied/);
    assert.deepEqual(storage.records(DOMAIN)['session-a'], { mode: 'full' });
    assertMode(app, A, 'full');

    storage.faults.failPut = new Error('write failed');
    app.emit('session/event', A, {
      type: 'user/message',
      source: { kind: 'user' },
      content: [{ type: 'text', text: 'Stop ponytail.' }],
    });
    assert.equal(sectionText(app.section, A), '', 'pending deactivation is visible immediately');
    await waitFor(() => sectionText(app.section, A).includes('level: full'));
    assert.ok(app.logs.some((line) => line.includes('failed to persist deactivation')));
    assert.deepEqual(storage.records(DOMAIN)['session-a'], { mode: 'full' });
    await app.disposeAll();
  });
});

test('a single invalid stored record is backed up and skipped without hiding other sessions', async () => {
  await withIsolatedConfig(async () => {
    const storage = await createMemoryStorage();
    storage.seed(DOMAIN, 'sessions', 'session-good', { mode: 'full' });
    storage.seed(DOMAIN, 'sessions', 'session-bad', { mode: 'bogus' });
    storage.seed(DOMAIN, 'sessions', 'session-ultra', { mode: 'ultra' });
    const app = await startPlugin(storage);
    const good = { id: 'session-good' };
    const bad = { id: 'session-bad' };
    const ultra = { id: 'session-ultra' };

    assertMode(app, good, 'full');
    assertMode(app, bad, 'off');
    assertMode(app, ultra, 'ultra');
    assert.deepEqual(Object.keys(storage.records(DOMAIN)).sort(), ['session-good', 'session-ultra']);
    assert.equal(storage.backups.length, 1);
    assert.equal(storage.backups[0].key, 'session-bad');
    assert.deepEqual(storage.backups[0].value, { mode: 'bogus' });
    assert.equal((await app.status(bad)).text, 'Ponytail: current off (inherited) • default off • session override: none');
    await app.disposeAll();
  });
});

test('records for deleted sessions are pruned on load while live and stored sessions keep theirs', async () => {
  await withIsolatedConfig(async () => {
    const storage = await createMemoryStorage();
    let app = await startPlugin(storage);
    const A = { id: 'session-a' };
    const B = { id: 'session-b' };
    const C = { id: 'session-c' };
    const D = { id: 'session-d' };
    await app.set(A, 'full');
    await app.set(B, 'ultra');
    await app.set(C, 'lite');
    await app.set(D, 'off');
    await app.disposeAll();
    assert.deepEqual(Object.keys(storage.records(DOMAIN)).sort(), ['session-a', 'session-b', 'session-c', 'session-d']);

    const persistence = {
      async list() {
        return [{ header: { id: 'session-a' } }, { header: { id: 'session-c' } }];
      },
    };
    const live = { list() { return [D]; } };
    app = await startPlugin(storage, { facility: storage.createFacility(), sessionPersistence: persistence, sessions: live });
    assert.deepEqual(Object.keys(storage.records(DOMAIN)).sort(), ['session-a', 'session-c', 'session-d']);
    assertMode(app, A, 'full');
    assertMode(app, B, 'off');
    assertMode(app, C, 'lite');
    assertMode(app, D, 'off');
    assert.equal((await app.status(D)).text, 'Ponytail: current off (session override) • default off • session override: off');
    await app.disposeAll();
  });

  await withIsolatedConfig(async () => {
    const storage = await createMemoryStorage();
    storage.seed(DOMAIN, 'sessions', 'session-a', { mode: 'full' });
    storage.seed(DOMAIN, 'sessions', 'session-b', { mode: 'ultra' });
    const app = await startPlugin(storage, {
      sessionPersistence: { async list() { throw new Error('registry offline'); } },
    });
    assert.deepEqual(Object.keys(storage.records(DOMAIN)).sort(), ['session-a', 'session-b']);
    assert.ok(app.logs.some((line) => line.includes('skipped stale session mode cleanup')));
    await app.disposeAll();
  });
});

test('hot reload leaves one prompt section, one command, seven skills, and no extra prompt text', async () => {
  await withIsolatedConfig(async () => {
    const { getPonytailInstructions } = require('../hooks/ponytail-instructions.js');
    const storage = await createMemoryStorage();
    const facility = storage.createFacility();
    const A = { id: 'session-a' };
    const C = { id: 'session-c' };

    let app = await startPlugin(storage, { facility });
    await app.set(A, 'full');
    assert.equal(sectionText(app.section, A), getPonytailInstructions('full'));
    assert.ok(sectionText(app.section, A).includes('PONYTAIL MODE ACTIVE — level: full'));
    assert.equal(sectionText(app.section, C), '');
    assert.equal(sectionText(app.section, A).split('PONYTAIL MODE ACTIVE').length - 1, 1);
    assert.equal(app.sections.size, 1);
    assert.equal(app.commands.size, 1);
    assert.equal(app.skills.size, 7);
    assert.equal((app.listeners.get('session/event') ?? []).length, 1);
    await app.disposeAll();
    assert.equal(app.sections.size, 0);
    assert.equal(app.commands.size, 0);
    assert.equal(app.skills.size, 0);
    assert.equal((app.listeners.get('session/event') ?? []).length, 0);

    app = await startPlugin(storage, { facility });
    assert.equal(app.sections.size, 1);
    assert.equal(app.commands.size, 1);
    assert.equal(app.skills.size, 7);
    assert.equal((app.listeners.get('session/event') ?? []).length, 1);
    assert.equal(sectionText(app.section, A), getPonytailInstructions('full'));
    assert.equal(sectionText(app.section, C), '');
    assert.equal(sectionText(app.section, A).length, getPonytailInstructions('full').length);
    await app.disposeAll();
  });
});
