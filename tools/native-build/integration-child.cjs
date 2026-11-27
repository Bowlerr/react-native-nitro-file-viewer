'use strict';
function plan(role) {
  if (
    ![
      'normal',
      'nonzero',
      'timeout',
      'cancel',
      'residual',
      'held-pipe',
      'helper-residual',
      'helper-held',
    ].includes(role)
  )
    throw Error('FIXED_ROLE');
  if (role === 'normal' || role === 'nonzero')
    return { exitCode: role === 'nonzero' ? 1 : 0, hold: false, helper: null };
  if (role === 'residual' || role === 'held-pipe')
    return {
      exitCode: 0,
      hold: false,
      helper: role === 'residual' ? 'helper-residual' : 'helper-held',
    };
  return { exitCode: 0, hold: true, helper: null };
}
function run(role) {
  const p = plan(role);
  process.exitCode = p.exitCode;
  if (p.helper) {
    const { spawn } = require('node:child_process');
    const helper = spawn(process.execPath, [__filename, p.helper], {
      detached: false,
      stdio: role === 'residual' ? 'ignore' : ['ignore', 1, 2],
      env: { PATH: '/usr/bin:/bin', LC_ALL: 'C', LANG: 'C' },
    });
    helper.unref();
    process.exitCode = 0;
    return;
  }
  if (p.hold) setInterval(() => {}, 60000);
}
if (require.main === module) {
  if (process.argv.length !== 3) throw Error('FIXED_ARGUMENTS');
  run(process.argv[2]);
}
module.exports = { run, plan };
