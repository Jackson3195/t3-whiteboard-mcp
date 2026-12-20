import { execFileSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { socketPath } from '../server/client.mjs';

if (import.meta.main === undefined) {
  throw new Error('The server requires Node.js 22.18+ on the 22.x line, or 24.2 and later.');
}

const root = resolve(import.meta.dirname, '..');
const helper = join(root, '.build/whiteboard-helper');
const label = 'local.t3-whiteboards.helper';
const plist = join(root, '.build', label + '.plist');

execFileSync(helper, ['--verify'], { stdio: 'inherit' });

// launchd doesn't source a shell profile. Pin the exact Node executable used
// for setup, including when it came from a version manager.
const agent = {
  Label: label,
  ProgramArguments: [helper, process.execPath, join(root, 'server/server.mjs'), dirname(socketPath)],
  LimitLoadToSessionType: 'Aqua',
  KeepAlive: true,
  ThrottleInterval: 5,
  ExitTimeOut: 10,
  StandardErrorPath: join(root, '.build/helper.log'),
};
execFileSync('/usr/bin/plutil', ['-convert', 'xml1', '-o', plist, '--', '-'], {
  input: JSON.stringify(agent),
});
console.log(`Created ${plist}`);
