const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

/** Minimal Cordis-like context recording everything the DSH plugin registers. */
function makeCtx(options = {}) {
  const sections = new Map();
  const commands = new Map();
  const skills = new Map();
  const listeners = new Map();
  const disposers = [];
  const logs = [];
  const services = new Map(Object.entries(options.services ?? {}));

  const ctx = {
    sections, commands, skills, listeners, logs, services,
    logger: {
      warn(message) { logs.push(String(message)); },
      error(message) { logs.push(String(message)); },
    },
    effect(fn) {
      const dispose = fn();
      if (typeof dispose === 'function') disposers.push(dispose);
      return dispose;
    },
    inject(deps, callback) {
      callback(ctx);
    },
    on(event, handler) {
      const list = listeners.get(event) ?? [];
      list.push(handler);
      listeners.set(event, list);
      const off = () => {
        const current = listeners.get(event) ?? [];
        const index = current.indexOf(handler);
        if (index >= 0) current.splice(index, 1);
        if (current.length === 0) listeners.delete(event);
      };
      disposers.push(off);
      return off;
    },
    get(key) {
      if (services.has(key)) return services.get(key);
      return ctx[key];
    },
    systemPrompt: {
      getSectionOrder: () => 500,
      section(definition) {
        sections.set(definition.name, definition);
        return () => sections.delete(definition.name);
      },
    },
    commands: {
      register(definition) {
        commands.set(definition.name, definition);
        return () => commands.delete(definition.name);
      },
    },
    skills: {
      register(definition) {
        skills.set(definition.name, definition);
        return () => skills.delete(definition.name);
      },
    },
  };
  ctx.storageDomain = options.storageDomain;
  if (options.sessionPersistence !== undefined) services.set('sessionPersistence', options.sessionPersistence);
  if (options.sessions !== undefined) services.set('sessions', options.sessions);
  for (const [key, value] of Object.entries(options.services ?? {})) {
    ctx[key] = value;
  }

  return {
    ctx, sections, commands, skills, listeners, logs,
    emit(event, ...args) {
      for (const handler of [...(listeners.get(event) ?? [])]) handler(...args);
    },
    async disposeAll() {
      for (const dispose of disposers.splice(0).reverse()) await dispose();
    },
  };
}

function clone(value) {
  return value === undefined ? undefined : structuredClone(value);
}

/**
 * In-memory KvFacet backend shared by real @deepseek-ai/dsh-storage-domain
 * facilities. It lets tests restart or hot-reload the plugin while checking
 * that the plugin's actual domain spec/table calls work against DSH's domain
 * layer (validation, single write chain, per-record deletes, backup-and-skip).
 */
async function createMemoryStorage() {
  const { DomainFacility } = await import('@deepseek-ai/dsh-storage-domain');
  const units = new Map();
  const backups = [];
  const faults = {
    failPut: null,
    failDelete: null,
    failOpen: null,
    putDelayMs: 0,
  };

  function unitData(name) {
    if (!units.has(name)) units.set(name, { version: 1, global: null, tables: new Map() });
    return units.get(name);
  }
  function tableMap(data, table) {
    if (!data.tables.has(table)) data.tables.set(table, new Map());
    return data.tables.get(table);
  }
  function seed(domainName, table, key, value) {
    const data = unitData(domainName);
    tableMap(data, table).set(key, clone(value));
  }

  const backend = {
    kv: {
      async open(descriptor) {
        if (faults.failOpen !== null) {
          const error = faults.failOpen;
          faults.failOpen = null;
          throw error;
        }
        const data = unitData(descriptor.name);
        let closed = false;
        const assertOpen = () => {
          if (closed) throw new Error('memory unit is closed');
        };
        return {
          async loadAll() {
            assertOpen();
            const tables = {};
            for (const table of descriptor.tables) {
              tables[table] = Object.fromEntries(
                [...tableMap(data, table)].map(([key, value]) => [key, clone(value)]),
              );
            }
            return { tables, global: clone(data.global) };
          },
          async putRecord(table, key, value) {
            assertOpen();
            if (faults.putDelayMs > 0) await new Promise((resolve) => setTimeout(resolve, faults.putDelayMs));
            if (faults.failPut !== null) {
              const error = faults.failPut;
              faults.failPut = null;
              throw error;
            }
            tableMap(data, table).set(key, clone(value));
          },
          async deleteRecord(table, key) {
            assertOpen();
            if (faults.failDelete !== null) {
              const error = faults.failDelete;
              faults.failDelete = null;
              throw error;
            }
            tableMap(data, table).delete(key);
          },
          async deleteRecords(table, keys) {
            assertOpen();
            if (faults.failDelete !== null) {
              const error = faults.failDelete;
              faults.failDelete = null;
              throw error;
            }
            for (const key of keys) tableMap(data, table).delete(key);
          },
          async backupRecord(table, key) {
            assertOpen();
            const records = tableMap(data, table);
            const value = records.get(key);
            records.delete(key);
            backups.push({ table, key, value: clone(value) });
            return `backup/${table}/${key}.json`;
          },
          async setGlobal(value) {
            assertOpen();
            data.global = clone(value);
          },
          async close() {
            closed = true;
          },
        };
      },
    },
    async close() {},
  };

  function createFacility() {
    const facilityCtx = {
      storage: { backend: { get(name) { if (name !== 'memory') throw new Error(`unknown backend ${name}`); return backend; } } },
      emit() {},
      logger: { warn() {}, error() {} },
    };
    return new DomainFacility(facilityCtx, { backend: 'memory', routes: {} });
  }

  return {
    units, backups, faults, backend, createFacility, seed,
    records(domainName, table = 'sessions') {
      const data = units.get(domainName);
      if (data === undefined) return {};
      return Object.fromEntries([...tableMap(data, table)].map(([key, value]) => [key, clone(value)]));
    },
  };
}

/** Isolate global default resolution from the developer's real environment. */
async function withIsolatedConfig(run) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ponytail-dsh-config-'));
  const previousXdg = process.env.XDG_CONFIG_HOME;
  const previousMode = process.env.PONYTAIL_DEFAULT_MODE;
  process.env.XDG_CONFIG_HOME = tmp;
  delete process.env.PONYTAIL_DEFAULT_MODE;
  try {
    return await run(tmp);
  } finally {
    if (previousXdg === undefined) delete process.env.XDG_CONFIG_HOME;
    else process.env.XDG_CONFIG_HOME = previousXdg;
    if (previousMode === undefined) delete process.env.PONYTAIL_DEFAULT_MODE;
    else process.env.PONYTAIL_DEFAULT_MODE = previousMode;
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

async function waitFor(predicate, timeoutMs = 1000) {
  const start = Date.now();
  for (;;) {
    const value = await predicate();
    if (value) return value;
    if (Date.now() - start > timeoutMs) throw new Error('timed out waiting for condition');
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

module.exports = { makeCtx, createMemoryStorage, withIsolatedConfig, waitFor };
