const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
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
  const mock = makeCtx({ storageDomain: storage.createFacility(), ...options });
  await apply(mock.ctx, options.config ?? {});
  return {
    ...mock,
    section: mock.sections.get('ponytail:instructions'),
    command: mock.commands.get('ponytail'),
  };
}

test('loads all seven bundled skills with upstream frontmatter', async () => {
  const { loadSkills } = await load();
  const skills = loadSkills();
  assert.deepEqual(skills.map(s => s.name), [
    'ponytail', 'ponytail-audit', 'ponytail-debt', 'ponytail-gain',
    'ponytail-help', 'ponytail-review', 'ponytail-task-to-pr',
  ]);
  const byName = Object.fromEntries(skills.map(s => [s.name, s]));
  assert.match(byName['ponytail-review'].description, /Quality review of a change/);
  assert.match(byName['ponytail-review'].content, /^Review a change like the senior developer/);
  assert.deepEqual(byName['ponytail-task-to-pr'].invocation, { modelInvocable: false, userInvocable: true });
  assert.deepEqual(byName['ponytail'].invocation, { modelInvocable: false, userInvocable: false });
  assert.deepEqual(byName['ponytail-review'].invocation, { modelInvocable: true, userInvocable: true });
});

test('new sessions default to off and switch modes through the persisted store', async () => {
  await withIsolatedConfig(async () => {
    const { getPonytailInstructions } = require('../hooks/ponytail-instructions.js');
    const storage = await createMemoryStorage();
    const app = await startPlugin(storage);
    const session = { id: 'session-switch' };

    assert.equal(sectionText(app.section, session), '');
    assert.deepEqual(storage.records(DOMAIN), {});

    let result = await app.command.handler({ agent: { session }, rawInput: ' full ' });
    assert.deepEqual(result, { kind: 'success', text: 'Ponytail mode set to full.' });
    assert.equal(sectionText(app.section, session), getPonytailInstructions('full'));
    assert.match(sectionText(app.section, session), /level: full/);
    assert.doesNotMatch(sectionText(app.section, session), /\*\*ultra\*\*/);
    assert.deepEqual(storage.records(DOMAIN), { 'session-switch': { mode: 'full' } });

    result = await app.command.handler({ agent: { session }, rawInput: 'lite' });
    assert.equal(result.text, 'Ponytail mode set to lite.');
    assert.match(sectionText(app.section, session), /level: lite/);

    result = await app.command.handler({ agent: { session }, rawInput: 'ultra' });
    assert.equal(result.text, 'Ponytail mode set to ultra.');
    assert.equal(storage.records(DOMAIN)['session-switch'].mode, 'ultra');

    await app.command.handler({ agent: { session }, rawInput: 'off' });
    assert.equal(sectionText(app.section, session), '');
    assert.deepEqual(storage.records(DOMAIN)['session-switch'], { mode: 'off' });

    await app.disposeAll();
    assert.equal(app.sections.size, 0);
    assert.equal(app.commands.size, 0);
  });
});

test('/ponytail grammar, status, default persistence, and errors', async () => {
  await withIsolatedConfig(async (tmp) => {
    const storage = await createMemoryStorage();
    const app = await startPlugin(storage);
    const session = { id: 'session-status' };
    const fresh = { id: 'session-fresh' };

    assert.equal(
      (await app.command.handler({ agent: { session }, rawInput: 'status' })).text,
      'Ponytail: current off (inherited) • default off • session override: none',
    );
    assert.equal(
      (await app.command.handler({ agent: { session }, rawInput: '' })).text,
      'Ponytail mode set to full.',
    );
    assert.equal(
      (await app.command.handler({ agent: { session }, rawInput: 'status' })).text,
      'Ponytail: current full (session override) • default off • session override: full',
    );

    assert.equal((await app.command.handler({ agent: { session }, rawInput: 'ultra' })).text, 'Ponytail mode set to ultra.');
    assert.equal((await app.command.handler({ agent: { session }, rawInput: 'bogus' })).kind, 'error');
    assert.equal((await app.command.handler({ agent: { session }, rawInput: 'default bogus' })).kind, 'error');
    assert.equal(
      (await app.command.handler({ agent: { session }, rawInput: 'default lite' })).text,
      'Default Ponytail mode set to lite.',
    );
    const saved = JSON.parse(fs.readFileSync(path.join(tmp, 'ponytail', 'config.json'), 'utf8'));
    assert.equal(saved.defaultMode, 'lite');

    assert.equal(
      (await app.command.handler({ agent: { session }, rawInput: 'status' })).text,
      'Ponytail: current ultra (session override) • default lite • session override: ultra',
    );
    assert.equal(
      (await app.command.handler({ agent: { session: fresh }, rawInput: 'status' })).text,
      'Ponytail: current lite (inherited) • default lite • session override: none',
    );
    assert.match(sectionText(app.section, fresh), /level: lite/);
    assert.equal(
      (await app.command.handler({ agent: { session: fresh }, rawInput: '' })).text,
      'Ponytail: current lite (inherited) • default lite • session override: none',
    );
    await app.disposeAll();
  });
});

test('/ponytail reset and explicit off stay distinct', async () => {
  await withIsolatedConfig(async () => {
    const storage = await createMemoryStorage();
    const app = await startPlugin(storage);
    const session = { id: 'session-reset' };

    await app.command.handler({ agent: { session }, rawInput: 'full' });
    await app.command.handler({ agent: { session }, rawInput: 'default lite' });
    let result = await app.command.handler({ agent: { session }, rawInput: 'reset' });
    assert.equal(result.kind, 'success');
    assert.equal(result.text, 'Ponytail session override cleared; current mode lite (inherited from default).');
    assert.equal(storage.records(DOMAIN)['session-reset'], undefined);
    assert.equal(
      (await app.command.handler({ agent: { session }, rawInput: 'status' })).text,
      'Ponytail: current lite (inherited) • default lite • session override: none',
    );
    assert.match(sectionText(app.section, session), /level: lite/);

    result = await app.command.handler({ agent: { session }, rawInput: 'reset' });
    assert.equal(result.text, 'Ponytail has no session override to clear; current mode lite (inherited from default).');

    await app.command.handler({ agent: { session }, rawInput: 'off' });
    assert.deepEqual(storage.records(DOMAIN)['session-reset'], { mode: 'off' });
    assert.equal(
      (await app.command.handler({ agent: { session }, rawInput: 'status' })).text,
      'Ponytail: current off (session override) • default lite • session override: off',
    );
    await app.command.handler({ agent: { session }, rawInput: 'default full' });
    assert.equal(
      (await app.command.handler({ agent: { session }, rawInput: 'status' })).text,
      'Ponytail: current off (session override) • default full • session override: off',
    );
    assert.equal(sectionText(app.section, session), '');
    await app.disposeAll();
  });
});

test('config validation accepts a pinned defaultMode and rejects unknown keys or modes', async () => {
  await withIsolatedConfig(async () => {
    const storage = await createMemoryStorage();
    const app = await startPlugin(storage, { config: { defaultMode: 'ultra' } });
    const session = { id: 'session-pinned' };
    assert.match(sectionText(app.section, session), /level: ultra/);
    assert.equal(
      (await app.command.handler({ agent: { session }, rawInput: 'status' })).text,
      'Ponytail: current ultra (inherited) • default ultra • session override: none',
    );
    await app.disposeAll();

    const { apply } = await load();
    await assert.rejects(() => apply(makeCtx().ctx, { defaultMode: 'review' }), /defaultMode must be one of/);
    await assert.rejects(() => apply(makeCtx().ctx, { mode: 'full' }), /unknown key "mode"/);
  });
});

test('a standalone "stop ponytail" or "normal mode" message persists an explicit off', async () => {
  await withIsolatedConfig(async () => {
    const storage = await createMemoryStorage();
    const app = await startPlugin(storage);
    const session = { id: 'session-natural' };
    const userMessage = (text) => ({
      type: 'user/message',
      source: { kind: 'user' },
      content: [{ type: 'text', text }],
    });

    await app.command.handler({ agent: { session }, rawInput: 'full' });
    assert.match(sectionText(app.section, session), /level: full/);

    app.emit('session/event', session, userMessage('add a normal mode toggle'));
    assert.match(sectionText(app.section, session), /level: full/);

    app.emit('session/event', session, userMessage('Stop ponytail.'));
    assert.equal(sectionText(app.section, session), '', 'deactivation applies before the next prompt step');
    await waitFor(() => storage.records(DOMAIN)['session-natural']?.mode === 'off');
    assert.deepEqual(storage.records(DOMAIN)['session-natural'], { mode: 'off' });
    assert.equal(
      (await app.command.handler({ agent: { session }, rawInput: 'status' })).text,
      'Ponytail: current off (session override) • default off • session override: off',
    );

    app.emit('session/event', session, userMessage('normal mode'));
    await new Promise((resolve) => setTimeout(resolve, 10));
    assert.deepEqual(storage.records(DOMAIN)['session-natural'], { mode: 'off' });
    await app.disposeAll();
  });
});

test('status reports unavailable persistence instead of crashing', async () => {
  await withIsolatedConfig(async () => {
    const { apply } = await load();
    const mock = makeCtx({
      storageDomain: {
        async open() { throw new Error('simulated corrupt storage'); },
      },
    });
    await apply(mock.ctx, {});
    const command = mock.commands.get('ponytail');
    const section = mock.sections.get('ponytail:instructions');
    const session = { id: 'session-broken-store' };

    assert.equal(sectionText(section, session), '');
    assert.equal(
      (await command.handler({ agent: { session }, rawInput: 'status' })).text,
      'Ponytail: current off (inherited) • default off • session override: unavailable',
    );
    const result = await command.handler({ agent: { session }, rawInput: 'full' });
    assert.equal(result.kind, 'error');
    assert.match(result.text, /simulated corrupt storage/);
    assert.ok(mock.logs.some((line) => line.includes('session mode storage unavailable')));
    assert.equal(sectionText(section, session), '');
    await mock.disposeAll();
  });
});
