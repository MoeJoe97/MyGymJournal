import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { attachSheetSwipeToClose } from '../src/ui/sheet-gesture.js';

class FakeElement {
  constructor() {
    this.listeners = new Map();
    this.scrollTop = 0;
    this.children = {};
  }

  addEventListener(type, listener, options) {
    const entries = this.listeners.get(type) || [];
    entries.push({ listener, options });
    this.listeners.set(type, entries);
  }

  querySelector(selector) {
    return this.children[selector] || null;
  }

  dispatch(type, event = {}) {
    for (const { listener } of this.listeners.get(type) || []) listener(event);
  }
}

function createHarness() {
  const sheet = new FakeElement();
  const handle = new FakeElement();
  const header = new FakeElement();
  const body = new FakeElement();
  sheet.children['.sheet-handle'] = handle;
  sheet.children['.sheet-header'] = header;
  sheet.children['.sheet-body'] = body;
  let closeCount = 0;
  attachSheetSwipeToClose(sheet, () => { closeCount += 1; });
  return { sheet, handle, header, body, closeCount: () => closeCount };
}

function touch(surface, type, x, y, target = surface) {
  const point = { clientX: x, clientY: y };
  surface.dispatch(type, {
    target,
    touches: type === 'touchend' || type === 'touchcancel' ? [] : [point],
    changedTouches: type === 'touchend' ? [point] : [],
  });
}

function swipe(surface, { startX = 20, startY = 100, endX = startX, endY = 200, target = surface } = {}) {
  touch(surface, 'touchstart', startX, startY, target);
  touch(surface, 'touchmove', endX, endY, target);
  touch(surface, 'touchend', endX, endY, target);
}

test('workout history body scrolls both directions without a dismissal listener', () => {
  const { body, closeCount } = createHarness();
  assert.equal(body.listeners.size, 0);
  body.scrollTop = 500;
  body.scrollTop = 0;
  assert.equal(body.scrollTop, 0);
  assert.equal(closeCount(), 0);
});

test('a swipe that begins while content is scrolled cannot dismiss after it reaches the top', () => {
  const { body, header, closeCount } = createHarness();
  body.scrollTop = 140;
  touch(header, 'touchstart', 20, 100);
  touch(header, 'touchmove', 20, 200);
  body.scrollTop = 0;
  touch(header, 'touchend', 20, 200);
  assert.equal(closeCount(), 0);
});

test('intentional downward swipe from the top dismisses only after touch ends', () => {
  const { handle, closeCount } = createHarness();
  touch(handle, 'touchstart', 20, 100);
  touch(handle, 'touchmove', 20, 181);
  assert.equal(closeCount(), 0);
  touch(handle, 'touchend', 20, 181);
  assert.equal(closeCount(), 1);
});

test('short downward gestures do not dismiss', () => {
  const { header, closeCount } = createHarness();
  swipe(header, { endY: 160 });
  assert.equal(closeCount(), 0);
});

test('horizontal gestures do not dismiss', () => {
  const { header, closeCount } = createHarness();
  swipe(header, { endX: 150, endY: 108 });
  assert.equal(closeCount(), 0);
});

test('upward gestures do not dismiss', () => {
  const { header, closeCount } = createHarness();
  swipe(header, { startY: 200, endY: 80 });
  assert.equal(closeCount(), 0);
});

test('interactive controls in the header remain usable', () => {
  const { header, closeCount } = createHarness();
  const button = { closest: (selector) => selector.includes('button') ? button : null };
  swipe(header, { target: button });
  assert.equal(closeCount(), 0);
});

test('the close button remains wired and every existing sheet uses the shared handler', async () => {
  const app = await readFile(new URL('../src/app.js', import.meta.url), 'utf8');
  assert.match(app, /closeExerciseLogBtn\.addEventListener\('click', closeExerciseLogSheet\)/);
  assert.match(app, /closeAccountSheetBtn\.addEventListener\('click', closeAccountSheet\)/);
  assert.match(app, /attachSheetSwipeToClose\(exerciseLogSheet, closeExerciseLogSheet\)/);
  assert.match(app, /attachSheetSwipeToClose\(accountSheet, closeAccountSheet\)/);
  assert.match(app, /\[\s*\[featureDom\.recordsSheet,[\s\S]*?attachSheetSwipeToClose\(sheet,fn\)/);
});

test('sheet gesture listeners stay passive and avoid preventing native scrolling', async () => {
  const source = await readFile(new URL('../src/ui/sheet-gesture.js', import.meta.url), 'utf8');
  assert.equal((source.match(/\{ passive: true \}/g) || []).length, 4);
  assert.doesNotMatch(source, /preventDefault/);
});
