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

test('mode followed by punctuation/whitespace and a message forwards that message', async () => {
  await withIsolatedConfig(async () => {
    const { apply, parsePonytailCommand } = await load();
    const storage = await createMemoryStorage();
    const mock = makeCtx({ storageDomain: storage.createFacility() });
    await apply(mock.ctx, {});
    const command = mock.commands.get('ponytail');
    const section = mock.sections.get('ponytail:instructions');
    const session = { id: 'session-forward' };
    const sent = [];
    const agent = {
      session,
      followup(message) { sent.push(message); },
    };

    let result = await command.handler({ agent, rawInput: ' full，你好' });
    assert.deepEqual(result, { kind: 'success', text: 'Ponytail mode set to full; message sent.' });
    assert.deepEqual(storage.records(DOMAIN)['session-forward'], { mode: 'full' });
    assert.match(sectionText(section, session), /level: full/);
    assert.equal(sent.length, 1);
    assert.equal(typeof sent[0].id, 'string');
    assert.equal(sent[0].role, 'user');
    assert.deepEqual(sent[0].source, { kind: 'user' });
    assert.deepEqual(sent[0].content, [{ type: 'text', text: '你好' }]);

    result = await command.handler({ agent, rawInput: ' ULTRA，Please check this, 好吗？' });
    assert.equal(result.text, 'Ponytail mode set to ultra; message sent.');
    assert.equal(storage.records(DOMAIN)['session-forward'].mode, 'ultra');
    assert.deepEqual(sent[1].content, [{ type: 'text', text: 'Please check this, 好吗？' }]);

    result = await command.handler({ agent, rawInput: ' lite。' });
    assert.deepEqual(result, { kind: 'success', text: 'Ponytail mode set to lite.' });
    assert.equal(sent.length, 2, 'trailing punctuation alone does not count as a message');
    assert.equal(storage.records(DOMAIN)['session-forward'].mode, 'lite');

    for (const rawInput of [' status 你好', ' reset 你好', ' default full 你好']) {
      result = await command.handler({ agent, rawInput });
      assert.equal(result.kind, 'error');
      assert.match(result.text, /does not take trailing text/);
    }
    assert.equal(sent.length, 2);
    assert.equal(storage.records(DOMAIN)['session-forward'].mode, 'lite');

    storage.faults.failPut = new Error('disk full');
    result = await command.handler({ agent, rawInput: ' off 你好' });
    assert.equal(result.kind, 'error');
    assert.match(result.text, /disk full/);
    assert.equal(sent.length, 2, 'a failed mode write must not send the message');
    assert.equal(storage.records(DOMAIN)['session-forward'].mode, 'lite');
    await mock.disposeAll();

    assert.deepEqual(parsePonytailCommand(' full，你好', 'off', 'off'), { type: 'set-mode', mode: 'full', message: '你好' });
    assert.deepEqual(parsePonytailCommand(' full 你好，世界 ', 'off', 'off'), { type: 'set-mode', mode: 'full', message: '你好，世界' });
    assert.deepEqual(parsePonytailCommand(' full。', 'off', 'off'), { type: 'set-mode', mode: 'full' });
    assert.deepEqual(parsePonytailCommand(' status，', 'off', 'off'), { type: 'status' });
    assert.deepEqual(parsePonytailCommand(' reset，', 'off', 'off'), { type: 'reset' });
    assert.deepEqual(parsePonytailCommand(' status 你好', 'off', 'off'), {
      type: 'invalid', reason: 'trailing-text', command: 'status', trailing: '你好',
    });
    assert.deepEqual(parsePonytailCommand(' default lite 你好', 'off', 'off'), {
      type: 'invalid', reason: 'trailing-text', command: 'default lite', trailing: '你好',
    });
    assert.deepEqual(parsePonytailCommand(' fullish', 'off', 'off'), {
      type: 'invalid', reason: 'invalid-mode', mode: 'fullish',
    });
  });
});

test('a forwarded message failure reports that the mode was saved and keeps the error', async () => {
  await withIsolatedConfig(async () => {
    const { apply } = await load();
    const storage = await createMemoryStorage();
    const mock = makeCtx({ storageDomain: storage.createFacility() });
    await apply(mock.ctx, {});
    const command = mock.commands.get('ponytail');
    const session = { id: 'session-forward-fail' };
    const agent = {
      session,
      followup() { throw new Error('inbox closed'); },
    };
    const result = await command.handler({ agent, rawInput: ' full 你好' });
    assert.equal(result.kind, 'error');
    assert.match(result.text, /mode set to full, but the message could not be sent: inbox closed/);
    assert.deepEqual(storage.records(DOMAIN)['session-forward-fail'], { mode: 'full' });
    await mock.disposeAll();
  });
});
