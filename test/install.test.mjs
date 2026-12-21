import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

// Exercise the copy/paste blocks without access to the user's launchctl or MCP.
// Native build, T3 detection and service startup are separate Mac smoke tests.
test('release guides verify the archive, preserve the previous install and recover a failed switch', t => {
  const home = mkdtempSync('/tmp/whiteboard guide-');
  t.after(() => rmSync(home, { recursive: true, force: true }));
  const bin = join(home, 'bin');
  const downloads = join(home, 'Downloads');
  const name = 't3-whiteboard-mcp';
  const zip = name + '-macos.zip';
  const target = join(home, 'Projects', name);
  const source = join(downloads, name);
  for (const dir of [bin, join(source, 'scripts'), join(source, 'server')]) mkdirSync(dir, { recursive: true });
  // Restrict PATH to these commands even if a stub goes missing.
  for (const cmd of ['bash','cat','cp','dirname','id','install','mkdir','mktemp','mv','rm','rmdir','shasum','touch','unzip']) {
    const path = ['/bin/', '/usr/bin/'].map(d => d + cmd).find(existsSync);
    symlinkSync(path, join(bin, cmd));
  }
  function stub(cmd, body) {
    writeFileSync(join(bin, cmd), '#!/bin/bash\nset -eu\n' + body, { mode: 0o755 });
  }
  stub('uname', 'echo Darwin');
  stub('npm', 'if [ "$1" = run ] && [ "$2" = setup ]; then mkdir -p .build; touch .build/whiteboard-helper; fi');
  stub('node', `if [ "$1" = scripts/setup.mjs ]; then pwd -P > .build/local.t3-whiteboards.helper.plist; fi`);
  stub('plutil', 'echo "$(cat "$6")/.build/whiteboard-helper"');
  stub('launchctl', `case "$1" in
    print) test -f "$HOME/running" ;;
    bootout) rm "$HOME/running" ;;
    bootstrap)
      if [ -f "$HOME/fail" ]; then rm "$HOME/fail"; exit 1; fi
      test "$(cat "$3")" -ef "$HOME/Projects/t3-whiteboard-mcp"
      touch "$HOME/running" ;;
    *) exit 2 ;;
  esac`);
  writeFileSync(join(source, 'scripts/install.sh'), readFileSync('scripts/install.sh'));
  writeFileSync(join(source, 'package-lock.json'), '{}');
  writeFileSync(join(source, 'server/connector.mjs'), '');
  const result = spawnSync('zip', ['-qr', zip, name], { cwd: downloads });
  assert.equal(result.status, 0);
  const sum = spawnSync('shasum', ['-a', '256', zip], { cwd: downloads }).stdout;
  const checksum = join(downloads, zip + '.sha256');
  const script = (file, match) => [...readFileSync(file, 'utf8').matchAll(/```sh\n([\s\S]*?)```/g)]
    .map(m => m[1]).find(block => block.includes(match));
  const install = script('INSTALL.md', 'install.sh" install');
  const upgrade = script('UPGRADE.md', 'install.sh" upgrade');
  function run(block, expectSuccess = true) {
    assert(block);
    const r = spawnSync('/bin/bash', ['-c', block], {
      env: { HOME: home, PATH: bin, TMPDIR: home }, cwd: home, encoding: 'utf8',
    });
    assert.equal(r.status === 0, expectSuccess, r.stdout + r.stderr);
    return r.stdout;
  }
  writeFileSync(checksum, '0'.repeat(64) + '  ' + zip + '\n');
  run(install, false);
  assert(!existsSync(target));
  writeFileSync(checksum, sum);
  run(install);
  run(install, false);
  const marker = join(target, 'previous-build');
  writeFileSync(marker, '');
  writeFileSync(join(home, 'fail'), '');
  run(upgrade, false);
  assert(existsSync(marker) && existsSync(join(home, 'running')));
  const log = run(upgrade);
  const backup = readdirSync(join(home, 'Projects')).find(dir =>
    existsSync(join(home, 'Projects', dir, 'previous/previous-build')));
  assert(backup && log.includes(backup) && !existsSync(marker));
  run(script('UPGRADE.md', 'REPLACE_ME').replace('.whiteboard.REPLACE_ME', backup));
  assert(existsSync(marker) && existsSync(join(home, 'running')));
  mkdirSync(join(target, '.git'));
  run(upgrade, false);
  assert(existsSync(marker) && existsSync(join(home, 'running')));
});
