// Run against a production build with its own profile and a disposable PDF.
const electron = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { setTimeout: sleep } = require('node:timers/promises');
const { PDFDocument, PDFName } = require('pdf-lib');

// The Node parent owns cleanup, including Chromium files written during exit.
if (!process.versions.electron) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'folio-smoke-'));
  const file = path.join(dir, 'test.pdf');
  const prepare = async () => {
    fs.copyFileSync(path.resolve(__dirname, '../samples/welcome.pdf'), file);
    if (process.argv.includes('--large')) {
      const doc = await PDFDocument.load(fs.readFileSync(file));
      const data = doc.context.stream(new Uint8Array(65 * 1024 * 1024));
      doc.catalog.set(PDFName.of('TestData'), doc.context.register(data));
      fs.writeFileSync(file, await doc.save({ useObjectStreams: false }));
    }
    const { spawnSync } = require('node:child_process');
    const result = spawnSync(electron, [__filename, dir], { stdio: 'inherit' });
    if (result.error) throw result.error;
    process.exitCode = result.status ?? 1;
  };
  prepare().finally(() => fs.rmSync(dir, { recursive: true, force: true }));
  return;
}

const { app, dialog } = electron;
const dir = process.argv[2];
app.setPath('userData', dir);
const file = path.join(dir, 'test.pdf');
process.argv = [process.execPath, __filename, file];
delete process.env.VITE_DEV_SERVER_URL;

async function annotationCount() {
  const pdf = await PDFDocument.load(fs.readFileSync(file));
  return pdf.getPages().reduce((count, page) =>
    count + (page.node.lookup(PDFName.of('Annots'))?.size() ?? 0), 0);
}

async function until(test, description) {
  for (let i = 0; i < 100; i++) {
    if (await test()) return;
    await sleep(100);
  }
  throw new Error('Timed out waiting for ' + description);
}

async function smoke(win) {
  const contents = win.webContents;
  const run = (code) => contents.executeJavaScript(code);
  contents.on('console-message', (details) => {
    if (details.level === 'error') console.error(details.message);
  });
  const original = await annotationCount();
  win.focus();
  await until(() => run('!!document.querySelector(".pdf-page-canvas")'), 'the CLI PDF to render');
  assert.equal(await run('typeof window.require'), 'undefined');
  await run('document.querySelector("button[title^=Draw]").click()');
  await until(() => run('!!document.querySelector(".pdf-live-ink-canvas")'), 'the ink tool');
  const [x, y] = await run(`(() => {
    const rect = document.querySelector('.pdf-page-canvas').getBoundingClientRect();
    return [Math.round(rect.left + 120), Math.round(rect.top + 200)];
  })()`);
  // Give the test its own touch pointer. A physical mouse moving over the
  // window during the long hold would cancel a synthetic mouse capture.
  contents.debugger.attach();
  const touch = (type, offset = 0) => contents.debugger.sendCommand('Input.dispatchTouchEvent', {
    type, touchPoints: type === 'touchEnd' ? [] : [{ x: x + offset, y: y + offset, id: 1 }],
  });
  const beforeDraw = fs.statSync(file).mtimeMs;
  await touch('touchStart');
  await touch('touchMove', 40);
  await touch('touchEnd');
  await touch('touchStart', 80);
  await touch('touchMove', 120);
  await sleep(1800);
  assert.equal(await annotationCount(), original, 'autosave must wait for pointer release');
  await touch('touchEnd');
  contents.debugger.detach();
  const waitForSave = async (before, expected) => {
    await until(() => fs.statSync(file).mtimeMs !== before, 'atomic save');
    assert.equal(await annotationCount(), expected);
  };
  await waitForSave(beforeDraw, original + 2);
  const shortcut = (key) => run(`window.dispatchEvent(new KeyboardEvent('keydown',
    { key: '${key}', ctrlKey: true, bubbles: true }))`);
  const beforeUndo = fs.statSync(file).mtimeMs;
  await shortcut('z');
  await shortcut('s');
  await waitForSave(beforeUndo, original + 1);
  await shortcut('y');
  await shortcut('w');
  await until(() => run('!!document.querySelector(".confirm-dialog")'), 'close confirmation');
  await sleep(1800);
  assert.equal(await annotationCount(), original + 1, 'the discard choice should remain available');
  await run('document.querySelector(".confirm-dialog .primary").click()');
  await until(() => run('!document.querySelector(".pdf-page-canvas")'), 'Save & Close');
  assert.equal(await annotationCount(), original + 2);
  assert.deepEqual(fs.readdirSync(dir).filter(name => name.endsWith('.pdf')), ['test.pdf']);
  dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [file] });
  await run('document.querySelector("button[title^=Open]").click()');
  await until(() => run('document.querySelectorAll(".pdf-ink-layer path").length >= 2'),
    'saved strokes after reopening');
  console.log('Electron smoke passed: open, draw, defer autosave, reload, undo, save, redo, save & close.');
}

app.once('browser-window-created', (_, win) => {
  win.webContents.once('did-finish-load', () => {
    smoke(win).then(() => app.quit()).catch(async error => {
      console.error(error, await win.webContents.executeJavaScript('document.body.innerText.slice(0, 500)'));
      app.exit(1);
    });
  });
});
setTimeout(() => app.exit(1), 45000).unref();
require('../dist-electron/main.js');
