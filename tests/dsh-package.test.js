const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const read = (rel) => fs.readFileSync(path.join(root, rel), 'utf8');

test('fork package metadata is distinct from the original adapter npm package', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.name, 'dsh-ponytail-phy-d');
  assert.notEqual(pkg.name, 'dsh-ponytail-kratos');
  assert.equal(pkg.version, '5.5.2');
  assert.equal(pkg.private, true, 'fork must not be publishable to npm');
  assert.equal(pkg.publishConfig, undefined);
  assert.equal(pkg.license, 'MIT');
  assert.equal(pkg.author.name, 'Dietrich Gebert');
  assert.ok(pkg.contributors.some((person) => person.name === 'KratosLee-6'));
  assert.equal(pkg.repository.url, 'git+https://github.com/Phy-D/dsh-ponytail.git');
  assert.equal(pkg.homepage, 'https://github.com/Phy-D/dsh-ponytail');
  assert.equal(pkg.bugs.url, 'https://github.com/Phy-D/dsh-ponytail/issues');
  assert.equal(pkg.dependencies['dsh-ponytail-kratos'], undefined);
  assert.equal(pkg.dependencies.zod, '^4.6.6');
  assert.equal(pkg.peerDependencies['@deepseek-ai/dsh-llm'], '>=0.3.0-rc.4 <0.5.0-0');
  assert.equal(pkg.peerDependencies['@deepseek-ai/dsh-storage-domain'], '>=0.3.0-rc.4 <0.5.0-0');
  assert.ok(pkg.files.includes('dsh/'));
  assert.ok(fs.existsSync(path.join(root, 'LICENSE')));
});

test('DSH bundle patch names the fork package and upstream publish stays on the original repository', () => {
  const patch = read('dsh/cordis.patch.yml');
  assert.match(patch, /name: 'dsh-ponytail-phy-d\/dsh'/);
  assert.doesNotMatch(patch, /dsh-ponytail-kratos/);

  const publish = read('.github/workflows/publish.yml');
  assert.match(publish, /if: github\.repository == 'KratosLee-6\/dsh-ponytail'/);

  const ci = read('.github/workflows/test.yml');
  assert.match(ci, /run: npm ci --no-audit --no-fund/);
});

test('fork docs describe persistence, reset, default off, and the new package name', () => {
  const readme = read('README.md');
  assert.match(readme, /dsh-ponytail-phy-d/);
  assert.match(readme, /\/ponytail reset/);
  assert.match(readme, /\/ponytail status/);
  assert.match(readme, /storageDomain/);
  assert.match(readme, /默认关闭|默认等级是 \*\*`off`\*\*/);
  assert.match(readme, /不发布 npm|不占用原作者的 npm 包名/);

  const changelog = read('CHANGELOG.md');
  assert.match(changelog, /^## 5\.5\.1/m);
  assert.match(changelog, /^## 5\.5\.0/m);
  assert.match(changelog, /storageDomain/);

  const doc = read('docs/dsh-persistence.md');
  assert.match(doc, /ponytail_session_modes/);
  assert.match(doc, /\/ponytail reset/);
});
