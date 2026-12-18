// The Rovo skill meets Forge's rovo:skill rules and names only tools the app really has, so the
// agent and MCP clients are never sent looking for an action that does not exist.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const manifest = readFileSync(new URL('manifest.yml', root), 'utf8').split('\n');
const skillText = readFileSync(new URL('skills/cluster-watch/SKILL.md', root), 'utf8');

// The lines of one module list (for example "  action:") up to the next module.
function block(name) {
  const start = manifest.indexOf(`  ${name}:`);
  assert.ok(start >= 0, `manifest has ${name}`);
  const out = [];
  for (const line of manifest.slice(start + 1)) {
    if (/^ {0,2}\S/.test(line) && !/^\s*#/.test(line)) break;
    out.push(line);
  }
  return out;
}
const keysIn = (lines) => lines.map((l) => l.match(/^ {4}- key: (\S+)$/)).filter(Boolean).map((m) => m[1]);
// The list items under a property such as "tools:" or "skills:" inside a block.
function listUnder(lines, prop) {
  const i = lines.findIndex((l) => l.trim() === `${prop}:`);
  assert.ok(i >= 0, `has ${prop}`);
  const indent = lines[i].search(/\S/);
  const items = [];
  for (const l of lines.slice(i + 1)) {
    const m = l.match(/^(\s*)- (\S+)$/);
    if (!m || m[1].length <= indent) break;
    items.push(m[2]);
  }
  return items;
}

const actions = keysIn(block('action'));
const [, front, body] = skillText.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
const field = (k) => (front.match(new RegExp(`^${k}: (.+)$`, 'm')) || [])[1];

test('SKILL.md frontmatter follows the rovo:skill rules', () => {
  const name = field('name');
  assert.equal(name, 'cluster-watch', 'name matches the directory');
  assert.match(name, /^[a-z0-9]+(-[a-z0-9]+)*$/);
  assert.ok(name.length <= 55);
  const description = field('description');
  assert.ok(description.length >= 50 && description.length <= 1024, `description is ${description.length} characters`);
  assert.ok(field('compatibility').length <= 500);
  assert.ok(body.split('\n').length <= 500, 'body within 500 lines');
});

test('the manifest declares the skill, gives it to the agent and lists real tools', () => {
  const skill = block('rovo:skill');
  assert.deepEqual(keysIn(skill), ['cluster-watch-skill']);
  assert.ok(skill.some((l) => l.trim() === 'dir: skills/cluster-watch'));
  const tools = listUnder(skill, 'tools');
  assert.deepEqual([...tools].sort(), [...actions].sort(), 'the skill may use every action, and only actions');
  assert.deepEqual(listUnder(block('rovo:agent'), 'skills'), ['cluster-watch-skill']);
  assert.deepEqual([...listUnder(block('rovo:mcp'), 'tools')].sort(), [...actions].sort(), 'the MCP server offers the same tools');
  assert.ok(manifest.includes('  rovo:'), 'app.rovo metadata, required from 5 Jan 2027');
});

test('every tool the skill names is one of the app\'s actions', () => {
  const rows = body.split('\n').filter((l) => l.startsWith('| ') && !l.startsWith('| The person') && !l.startsWith('|---'));
  const named = new Set(rows.flatMap((r) => r.split('|')[2].split(/,| then /).map((s) => s.trim()).filter(Boolean)));
  assert.ok(named.size >= 7);
  for (const t of named) assert.ok(actions.includes(t), `${t} is an action`);
  for (const a of actions) assert.ok(body.includes(a), `the skill explains ${a}`);
});

test('the skill keeps Faith\'s writing rules', () => {
  assert.ok(!skillText.includes('\u2014'), 'no em dashes');
});
