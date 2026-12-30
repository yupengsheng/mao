#!/usr/bin/env node
'use strict';

const { run } = require('../lib/cli');

run(process.argv.slice(2)).catch((err) => {
  const message = err && err.message ? err.message : String(err);
  // session send/answer --wait 用空消息 + exitCode 3 表示「等待人工处理」，不往 stderr 打空行
  if (message) process.stderr.write(message + '\n');
  process.exit(typeof err?.exitCode === 'number' ? err.exitCode : 1);
});
