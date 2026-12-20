import test from 'node:test';
import assert from 'node:assert/strict';
import yaml from 'js-yaml';
import { existsSync, readFileSync } from 'node:fs';

const root = new URL('../', import.meta.url);
const read = (path) => readFileSync(new URL(path, root), 'utf8');

test('Capacitor targets the existing Vite production output and iOS app identity', () => {
  const config = read('capacitor.config.js');
  assert.match(config, /appName:\s*['"]MyGymJournal['"]/);
  assert.match(config, /appId:\s*['"]com\.moejoe97\.mygymjournal['"]/);
  assert.match(config, /webDir:\s*['"]dist['"]/);
  const packageJson = JSON.parse(read('package.json'));
  assert.equal(packageJson.scripts['cap:sync'], 'cap sync ios');
  assert.equal(packageJson.dependencies['@capacitor/core'], '9.2.0');
  assert.equal(packageJson.dependencies['@capacitor/ios'], '9.2.0');
  assert.equal(packageJson.devDependencies['@capacitor/cli'], '9.2.0');
});

test('Codemagic builds an unsigned iOS Simulator app from local Vite assets', () => {
  const workflow = yaml.load(read('codemagic.yaml')).workflows['ios-simulator'];
  assert.equal(workflow.instance_type, 'mac_mini_m2');
  assert.equal(workflow.environment.node, 24);
  assert.ok(workflow.scripts.some(({ script }) => script.includes('npm run build')));
  assert.ok(workflow.scripts.some(({ script }) => script.includes('npx cap sync ios')));
  assert.ok(workflow.scripts.some(({ script }) => script.includes('CODE_SIGNING_ALLOWED=NO')));
  assert.ok(workflow.artifacts.some((artifact) => artifact.includes('MyGymJournal-iOS-Simulator.zip')));
  assert.ok(!workflow.scripts.some(({ script }) => /app-store|testflight|--upload/i.test(script)));
});

test('native platform skips PWA service worker setup without changing browser registration', () => {
  const pwa = read('src/pwa.js');
  assert.match(pwa, /if \(Capacitor\.isNativePlatform\(\)\) return/);
  assert.match(pwa, /navigator\.serviceWorker\.register\('\.\/sw\.js'\)/);
  assert.match(pwa, /beforeinstallprompt/);
});

test('Firebase authentication and Firestore persistence initialization remain unchanged', () => {
  const app = read('src/app.js');
  assert.match(app, /firebase\.initializeApp\(firebaseConfig\)/);
  assert.match(app, /auth\.setPersistence\(firebase\.auth\.Auth\.Persistence\.LOCAL\)/);
  assert.match(app, /db\.enablePersistence\(\{\s*synchronizeTabs:\s*true\s*\}\)/);
});

test('iOS project is generated and contains synchronized local web assets', () => {
  assert.ok(existsSync(new URL('ios/App/App.xcodeproj/project.pbxproj', root)), 'missing generated Xcode project');
  assert.ok(existsSync(new URL('ios/App/App/public/index.html', root)), 'missing bundled web app entry point');
  const syncedHtml = read('ios/App/App/public/index.html');
  assert.match(syncedHtml, /MyGymJournal|<html/i);
  assert.ok(!syncedHtml.includes('https://mygymjournal.vercel.app'), 'native app must not load the production website');
});
