/**
 * Ponytail for DeepSeek Harness (DSH).
 *
 * Adapts the original Ponytail prompts and skills to one DSH Host plugin:
 * - a system-prompt section carrying the active level's instructions;
 * - the `/ponytail` command switching level per session (off/lite/full/ultra),
 *   reporting status, resetting a session override, and persisting a default
 *   through Ponytail's own config file;
 * - durable per-session overrides keyed by the DSH session id in the native
 *   `ctx.storageDomain` store (domain `ponytail_session_modes`);
 * - the bundled skills registered as runtime skills so `/ponytail-review`,
 *   `/ponytail-audit`, ... and the `skill` tool resolve them.
 *
 * Upstream hooks (`hooks/ponytail-config.js`, `hooks/ponytail-instructions.js`)
 * are reused unchanged so levels, filtering, and config precedence stay in step
 * with the original project. The DSH adapter's own default is `off`. See
 * README.md for attribution.
 *
 * @module dsh-ponytail-phy-d/dsh
 */

import { createRequire } from 'node:module'
import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { z } from 'zod'
import { defineDomain, domainTable } from '@deepseek-ai/dsh-storage-domain'
import { createUserMessage } from '@deepseek-ai/dsh-llm'

const require = createRequire(import.meta.url)
const {
  normalizeMode,
  getConfigPath,
  isDeactivationCommand,
  writeDefaultMode,
} = require('../hooks/ponytail-config.js')
const { getPonytailInstructions } = require('../hooks/ponytail-instructions.js')

/** Cordis plugin name. */
export const name = 'dsh-ponytail'

/** The prompt registry and session storage this row contributes to. */
export const inject = ['systemPrompt', 'storageDomain']

const PLUGIN_ROOT = dirname(dirname(fileURLToPath(import.meta.url)))
const SKILLS_DIR = join(PLUGIN_ROOT, 'skills')
const COMMAND_HINT = '[lite|full|ultra|off] [message] | reset | status | default <mode>'
const RUNTIME_MODES = ['off', 'lite', 'full', 'ultra']
// DSH turns a leading `/ponytail` into an atomic command chip, so everything
// after the command name is rawInput. Accept the separators IMEs commonly insert.
const TRAILING_SEPARATORS = /^[\s，,。.;；:：!！?？、]+/u

/** Adapter default when neither the row config, the env var, nor upstream config names a mode. */
export const PLUGIN_DEFAULT_MODE = 'off'

/** Native DSH storage domain holding one record per session id. */
export const SESSION_MODE_DOMAIN = 'ponytail_session_modes'
const SESSION_TABLE = 'sessions'

/**
 * Durable per-session mode records. `per-record` keeps one document per
 * session under DSH's storage root; `backup-and-skip` moves a single corrupt
 * record aside instead of making every session fall back to memory-only.
 */
export const sessionModeDomainSpec = defineDomain({
  name: SESSION_MODE_DOMAIN,
  version: 1,
  layout: 'per-record',
  invalidRecords: 'backup-and-skip',
  tables: {
    sessions: domainTable(z.object({ mode: z.enum(RUNTIME_MODES) })),
  },
})

/**
 * Validate the row's config. Only `defaultMode` is accepted.
 * @param config raw row config.
 * @returns the pinned default mode, or undefined to resolve env/config/off.
 */
function resolveConfig(config) {
  const cfg = config ?? {}
  if (typeof cfg !== 'object' || Array.isArray(cfg)) {
    throw new TypeError('dsh-ponytail config must be an object')
  }
  for (const key of Object.keys(cfg)) {
    if (key !== 'defaultMode') {
      throw new TypeError(`dsh-ponytail config has unknown key "${key}" — config is { defaultMode }`)
    }
  }
  if (cfg.defaultMode === undefined) return undefined
  const mode = normalizeMode(cfg.defaultMode)
  if (mode === null) {
    throw new TypeError(`dsh-ponytail config defaultMode must be one of off, lite, full, ultra (got ${JSON.stringify(cfg.defaultMode)})`)
  }
  return mode
}

/**
 * Resolve the global default: upstream's env var, then its config file, then
 * this adapter's `off`. Upstream's own fallback (`full`) is intentionally not
 * inherited here because unconfigured DSH sessions must start with Ponytail off.
 * @returns the effective global default mode.
 */
export function readGlobalDefault() {
  const envMode = normalizeMode(process.env.PONYTAIL_DEFAULT_MODE)
  if (envMode) return envMode
  try {
    const raw = readFileSync(getConfigPath(), 'utf8').replace(/^\uFEFF/, '')
    const fileMode = normalizeMode(JSON.parse(raw).defaultMode)
    if (fileMode) return fileMode
  } catch {
    // Missing, unreadable, or invalid upstream config falls through to the DSH default.
  }
  return PLUGIN_DEFAULT_MODE
}

/**
 * Parse the tiny subset of YAML frontmatter the bundled SKILL.md files use:
 * scalar fields and `>` folded blocks.
 * @param source SKILL.md text.
 * @returns frontmatter fields and the Markdown body.
 */
function parseFrontmatter(source) {
  const match = source.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  if (match === null) return { fields: {}, body: source.trim() }
  const fields = {}
  let foldedKey = null
  for (const line of match[1].split(/\r?\n/)) {
    if (foldedKey !== null) {
      if (/^\s+\S/.test(line)) {
        fields[foldedKey] = (fields[foldedKey] === '' ? '' : `${fields[foldedKey]} `) + line.trim()
        continue
      }
      foldedKey = null
    }
    const folded = line.match(/^([\w-]+):\s*>\s*$/)
    if (folded !== null) {
      fields[folded[1]] = ''
      foldedKey = folded[1]
      continue
    }
    const simple = line.match(/^([\w-]+):\s*(.*)$/)
    if (simple !== null) {
      let value = simple[2].trim()
      if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) value = value.slice(1, -1)
      fields[simple[1]] = value
    }
  }
  return { fields, body: match[2].trim() }
}

/**
 * Load every bundled skill. `ponytail-task-to-pr` keeps upstream's
 * `disable-model-invocation` (user-only); the `ponytail` skill is user-only
 * here because `/ponytail` is the mode-switch command.
 * @returns DSH runtime skill registrations.
 */
export function loadSkills() {
  const dirs = readdirSync(SKILLS_DIR, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  const skills = []
  for (const dir of dirs) {
    let source
    try {
      source = readFileSync(join(SKILLS_DIR, dir, 'SKILL.md'), 'utf8')
    } catch {
      continue
    }
    const { fields, body } = parseFrontmatter(source)
    const skillName = fields.name || dir
    const description = fields.description || skillName
    const modelInvocable = fields['disable-model-invocation'] !== 'true' && skillName !== 'ponytail'
    const userInvocable = fields['disable-model-invocation'] === 'true' || fields['user-invocable'] !== 'false'
    skills.push({
      name: skillName,
      content: body,
      source: 'runtime',
      invocation: { modelInvocable, userInvocable: skillName === 'ponytail' ? false : userInvocable },
      description,
    })
  }
  return skills
}

/**
 * Interpret the `/ponytail` argument grammar.
 *
 * DSH command lines are not chat messages: everything after `/ponytail` is
 * `rawInput`. Following first-party `/plan` and `/goal`, a mode may be followed
 * by a separator (whitespace or Chinese/ASCII punctuation) and a message; the
 * handler sets the mode and forwards that message as an ordinary user prompt.
 * Status/reset/default take no trailing text, so they reject it explicitly
 * instead of silently dropping what the user typed.
 * @param rawInput command text after `/ponytail`.
 * @param currentMode the session's current effective mode.
 * @param fallbackMode the configured global default mode.
 * @returns a parsed command.
 */
export function parsePonytailCommand(rawInput, currentMode, fallbackMode = PLUGIN_DEFAULT_MODE) {
  const fallback = normalizeMode(fallbackMode) ?? PLUGIN_DEFAULT_MODE
  const trimmed = String(rawInput ?? '').trim()
  if (trimmed === '') {
    if (currentMode && currentMode !== 'off') return { type: 'status' }
    return { type: 'set-mode', mode: fallback === 'off' ? 'full' : fallback }
  }
  const modeMatch = /^(off|lite|full|ultra)(?![a-z0-9_-])([\s\S]*)$/iu.exec(trimmed)
  if (modeMatch !== null) {
    const mode = modeMatch[1].toLowerCase()
    const message = modeMatch[2].replace(TRAILING_SEPARATORS, '').trim()
    return message === '' ? { type: 'set-mode', mode } : { type: 'set-mode', mode, message }
  }
  const commandMatch = /^(status|reset|default)(?![a-z0-9_-])([\s\S]*)$/iu.exec(trimmed)
  if (commandMatch !== null) {
    const command = commandMatch[1].toLowerCase()
    const rest = commandMatch[2].replace(TRAILING_SEPARATORS, '').trim()
    if (command === 'status') {
      return rest === ''
        ? { type: 'status' }
        : { type: 'invalid', reason: 'trailing-text', command: 'status', trailing: rest }
    }
    if (command === 'reset') {
      return rest === ''
        ? { type: 'reset' }
        : { type: 'invalid', reason: 'trailing-text', command: 'reset', trailing: rest }
    }
    const defaultMatch = /^(off|lite|full|ultra)(?![a-z0-9_-])([\s\S]*)$/iu.exec(rest)
    if (defaultMatch === null) return { type: 'invalid', reason: 'invalid-default-mode' }
    const mode = defaultMatch[1].toLowerCase()
    const extra = defaultMatch[2].replace(TRAILING_SEPARATORS, '').trim()
    return extra === ''
      ? { type: 'set-default', mode }
      : { type: 'invalid', reason: 'trailing-text', command: `default ${mode}`, trailing: extra }
  }
  const primary = trimmed.split(/\s+/u)[0].toLowerCase()
  return { type: 'invalid', reason: 'invalid-mode', mode: primary }
}

/** Read an optional Cordis service without requiring it as a hard dependency. */
function optionalService(ctx, key) {
  try {
    if (typeof ctx.get === 'function') {
      const service = ctx.get(key)
      if (service !== undefined) return service
    }
  } catch {
    // Fall through to the direct property used by simple test contexts.
  }
  return ctx[key]
}

/** Extract the stable DSH session id used as the durable record key. */
function sessionIdOf(session) {
  const id = session?.id
  return typeof id === 'string' && id.length > 0 ? id : undefined
}

/** Render an error for a command result. */
function errorText(error) {
  return error?.message ?? String(error)
}

/**
 * Drop records whose session no longer exists. Uses DSH's persisted session
 * list plus the live session store, so hot reload never prunes an active session
 * that has not flushed yet. If the registry cannot be read, nothing is pruned.
 */
async function pruneStaleOverrides(ctx, table, logWarning) {
  let keys
  try {
    keys = [...table.keys()]
  } catch (error) {
    logWarning(`dsh-ponytail: cannot inspect session mode records: ${errorText(error)}`)
    return
  }
  if (keys.length === 0) return
  const persistence = optionalService(ctx, 'sessionPersistence')
  if (persistence === undefined || typeof persistence.list !== 'function') return
  let snapshots
  try {
    snapshots = await persistence.list()
  } catch (error) {
    logWarning(`dsh-ponytail: skipped stale session mode cleanup: ${errorText(error)}`)
    return
  }
  const known = new Set()
  for (const snapshot of snapshots ?? []) {
    const id = snapshot?.header?.id
    if (typeof id === 'string') known.add(id)
  }
  try {
    const live = optionalService(ctx, 'sessions')
    for (const session of live?.list?.() ?? []) {
      if (typeof session?.id === 'string') known.add(session.id)
    }
  } catch {
    // The persisted list is still authoritative for stored sessions.
  }
  const stale = keys.filter((key) => !known.has(key))
  if (stale.length === 0) return
  try {
    await table.deleteMany(stale)
  } catch (error) {
    logWarning(`dsh-ponytail: failed to remove stale session mode records: ${errorText(error)}`)
  }
}

/**
 * Register the prompt section, `/ponytail` command, and bundled skills.
 * @param ctx plugin context.
 * @param config row config (`defaultMode`).
 */
export async function apply(ctx, config) {
  const pinnedDefault = resolveConfig(config)
  const defaultMode = () => pinnedDefault ?? readGlobalDefault()
  const logWarning = (message) => {
    try {
      ctx.logger?.warn?.(message)
    } catch {
      // Logging must never break prompt assembly or a command result.
    }
  }

  let table
  let storageError
  let readErrorLogged = false
  const pendingOverrides = new Map()
  let pendingSeq = 0

  const storageDomain = ctx.storageDomain ?? optionalService(ctx, 'storageDomain')
  if (storageDomain !== undefined && typeof storageDomain.open === 'function') {
    try {
      const domain = await storageDomain.open(sessionModeDomainSpec)
      ctx.effect(() => () => domain.close(), 'dsh-ponytail: session mode storage')
      table = domain.table(SESSION_TABLE)
      await pruneStaleOverrides(ctx, table, logWarning)
    } catch (error) {
      table = undefined
      storageError = error
      logWarning(`dsh-ponytail: session mode storage unavailable, session overrides cannot be saved: ${errorText(error)}`)
    }
  } else {
    storageError = new Error('storageDomain service is unavailable')
    logWarning(`dsh-ponytail: ${storageError.message}; session overrides cannot be saved`)
  }

  const storedMode = (id) => {
    if (table === undefined) return undefined
    try {
      return normalizeMode(table.get(id)?.mode) ?? undefined
    } catch (error) {
      storageError = error
      if (!readErrorLogged) {
        readErrorLogged = true
        logWarning(`dsh-ponytail: cannot read session mode records: ${errorText(error)}`)
      }
      return undefined
    }
  }

  const overrideOf = (session) => {
    const id = sessionIdOf(session)
    if (id === undefined) return undefined
    const pending = pendingOverrides.get(id)
    if (pending !== undefined) return pending.mode
    return storedMode(id)
  }
  const modeOf = (session) => overrideOf(session) ?? defaultMode()

  const settlePending = (id, token) => {
    if (pendingOverrides.get(id)?.token === token) pendingOverrides.delete(id)
  }

  ctx.effect(() => ctx.systemPrompt.section({
    name: 'ponytail:instructions',
    order: ctx.systemPrompt.getSectionOrder('PLAN_POLICY'),
    interpolate: false,
    replacement: 'Ponytail mode changed; the instructions below replace the earlier Ponytail instructions.',
    retirement: 'Ponytail mode is off. The earlier Ponytail instructions no longer apply.',
    text: (context) => {
      const session = context.agent?.session ?? context.session
      if (session === undefined) return ''
      const mode = modeOf(session)
      return mode === 'off' ? '' : getPonytailInstructions(mode)
    },
  }), 'dsh-ponytail: instructions section')

  // "stop ponytail" / "normal mode" as the whole user message turns the level off,
  // matching the upstream Pi/Claude behavior. The pending overlay makes the new
  // level visible before the next step assembles, then clears once DSH's storage
  // domain has durably written the same value.
  ctx.on('session/event', (session, event) => {
    if (event?.type !== 'user/message' || event.source?.kind !== 'user') return
    const text = (event.content ?? [])
      .filter((block) => block?.type === 'text')
      .map((block) => block.text)
      .join('\n')
    if (!isDeactivationCommand(text) || modeOf(session) === 'off') return
    const id = sessionIdOf(session)
    if (id === undefined) return
    if (table === undefined) {
      logWarning(`dsh-ponytail: cannot persist deactivation for session ${id}: ${errorText(storageError ?? new Error('session mode storage is unavailable'))}`)
      return
    }
    const entry = { mode: 'off', token: ++pendingSeq }
    pendingOverrides.set(id, entry)
    Promise.resolve()
      .then(() => table.put(id, { mode: 'off' }))
      .then(() => settlePending(id, entry.token), (error) => {
        settlePending(id, entry.token)
        logWarning(`dsh-ponytail: failed to persist deactivation for session ${id}: ${errorText(error)}`)
      })
  })

  ctx.inject(['commands'], (commandCtx) => {
    commandCtx.effect(() => commandCtx.commands.register({
      name: 'ponytail',
      description: 'Switch ponytail level (lite/full/ultra/off), optionally sending a message, reset/report the session mode, or set the default',
      input: { hint: COMMAND_HINT },
      handler: async ({ agent, rawInput }) => {
        const session = agent.session
        const current = modeOf(session)
        const globalDefault = defaultMode()
        const parsed = parsePonytailCommand(rawInput, current, globalDefault)
        if (parsed.type === 'status') {
          const override = overrideOf(session)
          if (table === undefined || storageError !== undefined) {
            return {
              kind: 'success',
              text: `Ponytail: current ${current} (inherited) • default ${globalDefault} • session override: unavailable`,
            }
          }
          return {
            kind: 'success',
            text: override === undefined
              ? `Ponytail: current ${current} (inherited) • default ${globalDefault} • session override: none`
              : `Ponytail: current ${current} (session override) • default ${globalDefault} • session override: ${override}`,
          }
        }
        if (parsed.type === 'set-default') {
          let written
          try {
            written = writeDefaultMode(parsed.mode)
          } catch (error) {
            return { kind: 'error', text: `Failed to save default mode: ${errorText(error)}` }
          }
          if (!written) return { kind: 'error', text: 'Invalid default mode.' }
          const effective = defaultMode()
          return {
            kind: 'success',
            text: effective === written
              ? `Default Ponytail mode set to ${written}.`
              : `Saved default ${written}, but an override keeps the default at ${effective}.`,
          }
        }
        if (parsed.type === 'set-mode') {
          const id = sessionIdOf(session)
          if (id === undefined) {
            return { kind: 'error', text: 'Failed to save ponytail mode: this session has no stable id.' }
          }
          if (table === undefined) {
            return {
              kind: 'error',
              text: `Failed to save ponytail mode: ${errorText(storageError ?? new Error('session mode storage is unavailable'))}`,
            }
          }
          try {
            await table.put(id, { mode: parsed.mode })
          } catch (error) {
            return { kind: 'error', text: `Failed to save ponytail mode: ${errorText(error)}` }
          }
          if (parsed.message !== undefined) {
            if (typeof agent?.followup !== 'function') {
              return {
                kind: 'error',
                text: `Ponytail mode set to ${parsed.mode}, but this session cannot accept the forwarded message.`,
              }
            }
            try {
              agent.followup(createUserMessage({
                content: [{ type: 'text', text: parsed.message }],
                source: { kind: 'user' },
              }))
            } catch (error) {
              return {
                kind: 'error',
                text: `Ponytail mode set to ${parsed.mode}, but the message could not be sent: ${errorText(error)}`,
              }
            }
            return { kind: 'success', text: `Ponytail mode set to ${parsed.mode}; message sent.` }
          }
          return { kind: 'success', text: `Ponytail mode set to ${parsed.mode}.` }
        }
        if (parsed.type === 'reset') {
          const id = sessionIdOf(session)
          if (id === undefined) {
            return { kind: 'error', text: 'Failed to reset ponytail mode: this session has no stable id.' }
          }
          if (table === undefined) {
            return {
              kind: 'error',
              text: `Failed to reset ponytail mode: ${errorText(storageError ?? new Error('session mode storage is unavailable'))}`,
            }
          }
          let removed
          try {
            removed = await table.delete(id)
          } catch (error) {
            return { kind: 'error', text: `Failed to reset ponytail mode: ${errorText(error)}` }
          }
          pendingOverrides.delete(id)
          const effective = defaultMode()
          return {
            kind: 'success',
            text: removed
              ? `Ponytail session override cleared; current mode ${effective} (inherited from default).`
              : `Ponytail has no session override to clear; current mode ${effective} (inherited from default).`,
          }
        }
        if (parsed.type === 'invalid' && parsed.reason === 'trailing-text') {
          return {
            kind: 'error',
            text: `/ponytail ${parsed.command} does not take trailing text ("${parsed.trailing}"). Send the command alone, or use /ponytail full <message> to set a mode and send a message together.`,
          }
        }
        if (parsed.type === 'invalid' && parsed.reason === 'invalid-default-mode') {
          return { kind: 'error', text: 'Unknown default Ponytail mode. Use /ponytail default off|lite|full|ultra.' }
        }
        return {
          kind: 'error',
          text: `Unknown ponytail mode "${parsed.mode}". Use lite, full, ultra, off, reset, status, or default <mode>.`,
        }
      },
    }), 'dsh-ponytail: /ponytail command')
  })

  ctx.inject(['skills'], (skillCtx) => {
    for (const skill of loadSkills()) {
      skillCtx.effect(() => skillCtx.skills.register(skill), `dsh-ponytail: skill ${skill.name}`)
    }
  })
}
