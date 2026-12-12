const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { validateConfig } = require('../scripts/config.cjs');
const packageRoot = path.resolve(__dirname, '..');
const appId = 'wxc7275031f0e23983';

test('default production configuration uses the registered identity and isolated session key', () => {
  const env = { ...process.env };
  delete env.LUXURY_MINIPROGRAM_APP_ID;
  delete env.LUXURY_MINIPROGRAM_API_BASE;
  env.WECHAT_MINIPROGRAM_APP_SECRET = 'synthetic-secret-must-not-be-emitted';
  const result = spawnSync(process.execPath, ['-e', "console.log(JSON.stringify(require('./scripts/config.cjs').validateConfig()))"], { cwd: packageRoot, env, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const config = JSON.parse(result.stdout);
  assert.equal(config.appId, appId);
  assert.equal(config.apiBase, 'https://api.evsub.ndacar.com');
  assert.equal(config.storageKey, 'luxury-subscription:wxc7275031f0e23983:customer-session:v1');
  assert.doesNotMatch(result.stdout + result.stderr, /synthetic-secret-must-not-be-emitted|appSecret|merchantId/);
});

test('production refuses another well-formed AppID instead of silently changing account', () => {
  for (const other of ['wx123456789abcdef0', 'wxb5115e5a5f70f1b1', '', 'wx0000000000000000']) {
    assert.throws(() => validateConfig({ appId: other }));
  }
  assert.equal(validateConfig({ appId }).appId, appId);
});

test('an inherited conflicting AppID fails without echoing environment values', () => {
  for (const override of ['wx123456789abcdef0', 'synthetic-secret-in-the-wrong-variable', '']) {
    const result = spawnSync(process.execPath, ['-e', "require('./scripts/config.cjs').validateConfig()"], { cwd: packageRoot, env: { ...process.env, LUXURY_MINIPROGRAM_APP_ID: override }, encoding: 'utf8' });
    assert.notEqual(result.status, 0);
    assert.doesNotMatch(result.stdout + result.stderr, /synthetic-secret-in-the-wrong-variable/);
  }
});
