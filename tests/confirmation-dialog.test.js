import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const app = readFileSync(new URL('../src/app.js', import.meta.url), 'utf8');
const styles = readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const html = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
const clearFlow = app.slice(app.indexOf('async function clearLocalDataForCurrentUser()'), app.indexOf('// Override account deletion cleanup'));
const confirmation = app.slice(app.indexOf('function requestConfirmation('), app.indexOf('let manualWorkoutLock'));

test('Settings Clear Local Data opens the shared confirmation dialog', () => {
  assert.match(app, /getElementById\('clearLocalDataButton'\)\?\.addEventListener\('click', clearLocalDataForCurrentUser\)/);
  assert.match(clearFlow, /requestConfirmation\(\{ title: 'Clear local data\?'/);
  assert.match(confirmation, /className = 'modal open confirmation-modal'/);
  assert.match(confirmation, /setAttribute\('role', 'alertdialog'\)/);
  assert.match(confirmation, /document\.body\.appendChild\(modal\)/);
});

test('confirmation layer is above the transformed Settings sheet and existing overlays', () => {
  const sheet = styles.match(/\.sheet\s*\{([^}]+)\}/)?.[1] || '';
  const dialog = styles.match(/\.confirmation-modal\s*\{([^}]+)\}/)?.[1] || '';
  assert.match(sheet, /z-index:\s*1000/);
  assert.match(sheet, /transform:/);
  assert.match(dialog, /z-index:\s*(\d+)\s*!important/);
  assert.ok(Number(dialog.match(/z-index:\s*(\d+)/)?.[1]) > 5000, 'confirmation must exceed the highest existing overlay layer');
  assert.match(confirmation, /element\.inert = true/);
  assert.match(confirmation, /element\.setAttribute\('aria-hidden', 'true'\)/);
  assert.match(confirmation, /element\.inert = inert/);
  assert.match(confirmation, /returnFocus\.focus\(\)/);
});

test('repeated taps cannot open competing Clear Local Data confirmations', () => {
  assert.match(app, /let clearLocalDataConfirmationPending = false/);
  assert.match(clearFlow, /if \(!uid \|\| clearLocalDataConfirmationPending\) return/);
  assert.match(clearFlow, /clearLocalDataConfirmationPending = true/);
  assert.match(clearFlow, /finally \{ release\?\.\(\); clearLocalDataConfirmationPending = false; \}/);
  assert.equal((clearFlow.match(/requestConfirmation\(/g) || []).length, 1);
});

test('Cancel closes the confirmation without clearing local data', () => {
  assert.match(confirmation, /cancel\.addEventListener\('click', \(\) => finish\(false\)\)/);
  assert.match(clearFlow, /if \(await requestConfirmation\([\s\S]*?\)\) \{[\s\S]*?await clearMyGymJournalLocalData\(uid\)/);
  assert.match(confirmation, /modal\.remove\(\)/);
});

test('unsynchronized-workout warnings remain in the Clear Local Data confirmation', () => {
  assert.match(clearFlow, /Unsynchronized workout operations: \$\{unresolved\}/);
  assert.match(clearFlow, /A pending server write may still complete after local data is cleared\./);
  assert.match(clearFlow, /Any unconfirmed workout drafts will be removed\./);
});

test('other destructive and standard confirmations keep using the shared dialog architecture', () => {
  assert.match(html, /id="clearLocalDataButton"/);
  assert.match(confirmation, /destructive \? 'link-btn danger confirmation-destructive' : 'link-btn accent'/);
  assert.match(confirmation, /overlay\.addEventListener\('click', \(\) => finish\(false\)\)/);
  assert.match(app, /requestConfirmation\(\{[\s\S]*?confirmLabel:/);
});
