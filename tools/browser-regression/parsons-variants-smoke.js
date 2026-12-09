/*
 * Parsons variant smoke tests: indentation-as-task, touch pointer dragging,
 * and Parsons content served through the SQL and Automata question types.
 * Writes its own content fixtures, so it runs against a plain `invoke serve`.
 *
 *   node tools/browser-regression/parsons-variants-smoke.js
 *   H5P_CHROMIUM_PATH=/usr/bin/chromium H5P_HEADED=1 node ...
 */
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const baseUrl = process.env.H5P_BASE_URL || 'http://127.0.0.1:8080';
const contentRoot = path.resolve(__dirname, '../../../../content');
const executablePath = process.env.H5P_CHROMIUM_PATH || undefined;
const headless = process.env.H5P_HEADED !== '1';

const expect = (condition, message) => {
  if (!condition) throw new Error(message);
};
const normalize = (text) => String(text || '').replace(/\s+/g, ' ').trim();

const BASE_DEPS = [
  ['FontAwesome', 4, 5],
  ['H5P.Transition', 1, 0],
  ['H5P.FontIcons', 1, 0],
  ['jQuery.ui', 1, 10],
  ['H5P.JoubelUI', 1, 3],
  ['H5P.Components', 1, 0],
  ['H5P.Question', 1, 5],
  ['H5P.LibCodeTools', 6, 106],
  ['H5P.CodeQuestion', 6, 152],
];
const MACHINE_DEPS = {
  'H5P.PythonQuestion': [['H5P.PythonQuestion', 6, 189]],
  'H5P.SQLQuestion': [['H5P.LibMathTools', 1, 0], ['H5P.SQLQuestion', 6, 113]],
  'H5P.AutomataQuestion': [['H5P.LibAutomataTools', 1, 1], ['H5P.AutomataQuestion', 1, 13]],
};

/**
 * Writes a Parsons content fixture for the given machine.
 * @param {string} machineName Main library of the content.
 * @param {string} folder Content folder name.
 * @param {string} title Human readable title.
 * @param {object} parsons Parsons grading settings (lines, distractors, ...).
 * @returns {void}
 */
function writeFixture(machineName, folder, title, parsons, gradingMethod = 'parsons') {
  const target = path.join(contentRoot, folder);
  fs.mkdirSync(target, { recursive: true });
  // Drop persisted learner sessions and versioned backups so every run
  // starts from the authored content (otherwise the editor offers a reset).
  fs.rmSync(path.join(target, 'sessions'), { recursive: true, force: true });
  for (const entry of fs.readdirSync(target)) {
    if (/^\d+\.\d+_/.test(entry)) {
      fs.rmSync(path.join(target, entry), { recursive: true, force: true });
    }
  }
  const deps = [...BASE_DEPS, ...(MACHINE_DEPS[machineName] || [])];
  fs.writeFileSync(path.join(target, 'h5p.json'), JSON.stringify({
    title,
    language: 'de',
    mainLibrary: machineName,
    license: 'U',
    defaultLanguage: 'de',
    embedTypes: ['iframe'],
    preloadedDependencies: deps.map(([machine, major, minor]) => ({
      machineName: machine, majorVersion: major, minorVersion: minor,
    })),
  }));
  fs.writeFileSync(path.join(target, 'content.json'), JSON.stringify({
    contentType: 'text_only',
    editorSettings: { instructions: 'Ordne die Codezeilen zu einem lauffähigen Programm.' },
    gradingSettings: {
      gradingMethod,
      [gradingMethod]: gradingMethod === 'parsons' ? parsons : parsons,
    },
    advancedOptions: { showConsole: true, enableSaveLoadButtons: false },
  }, null, 2));
}

function lineIds(frame) {
  return frame.locator('.codequestion-parsons-item')
    .evaluateAll((items) => items.map((item) => item.dataset.lineId));
}

async function arrange(frame, target) {
  for (let index = 0; index < target.length; index += 1) {
    for (let guard = 0; guard < 30; guard += 1) {
      const current = await lineIds(frame);
      const position = current.indexOf(target[index]);
      if (position === index) break;
      await frame.locator('.codequestion-parsons-item').nth(position)
        .locator('.codequestion-parsons-item__move--up').click();
    }
  }

  const actual = await lineIds(frame);
  expect(JSON.stringify(actual) === JSON.stringify(target),
    `Could not arrange ${JSON.stringify(target)}, got ${JSON.stringify(actual)}`);
}

async function openPlayer(browser, machineName, folder) {
  const page = await browser.newPage();
  await page.goto(`${baseUrl}/view/${machineName}/${folder}`, { waitUntil: 'load' });
  const iframe = await page.waitForSelector('iframe.h5p-iframe', { timeout: 30000 });
  const frame = await iframe.contentFrame();
  await frame.waitForSelector('.codequestion-parsons-item', { timeout: 30000 });

  return { page, frame };
}

async function checkAnswer(page, frame) {
  await frame.locator('.h5p-question-check-answer').click();
  await frame.waitForSelector('.h5p-question-retry', { timeout: 15000 });
  await page.waitForTimeout(300);

  return normalize(await frame.locator('.h5p-question-feedback').textContent());
}

async function retry(page, frame) {
  await frame.locator('.h5p-question-retry').click();
  await frame.waitForSelector('.h5p-question-check-answer', { state: 'visible', timeout: 15000 });
  await page.waitForTimeout(300);
}

/**
 * With the indentation task enabled, lines render stripped and learners set
 * the indent level; wrong indentation fails an otherwise correct order.
 * @param {import('playwright').Browser} browser Browser instance.
 * @returns {Promise<void>}
 */
async function indentTask(browser) {
  const folder = 'PythonParsonsIndent';
  writeFixture('H5P.PythonQuestion', folder, 'Parsons mit Einrückungs-Aufgabe', {
    indentationTask: true,
    lines: [
      { code: 'total = 0' },
      { code: 'for n in numbers:' },
      { code: '    total += n' },
      { code: 'print(total)' },
    ],
    explanation: 'Der Schleifenkörper muss eingerückt sein.',
  });
  const { page, frame } = await openPlayer(browser, 'H5P.PythonQuestion', folder);

  const codes = await frame.locator('.codequestion-parsons-item code').allTextContents();
  expect(codes.includes('total += n'), `Lines must render stripped, got ${JSON.stringify(codes)}`);
  expect(!codes.includes('    total += n'), 'The authored indentation must not leak into the display.');
  expect(await frame.locator('.codequestion-parsons-item__move--indent').count() === 4,
    'Every movable line needs an indent button.');

  await arrange(frame, ['line_0', 'line_1', 'line_2', 'line_3']);
  let feedback = await checkAnswer(page, frame);
  let correct = await frame.locator('.codequestion-parsons-item--correct').count();
  let incorrect = await frame.locator('.codequestion-parsons-item--incorrect').count();
  expect(correct === 3 && incorrect === 1,
    `Correct order with wrong indentation must fail with one wrong line, got ${correct}/${incorrect}`);
  expect(/nicht bestanden|you failed/i.test(feedback), `Expected failure, got "${feedback}"`);

  await retry(page, frame);
  await arrange(frame, ['line_0', 'line_1', 'line_2', 'line_3']);
  await frame.locator('.codequestion-parsons-item[data-line-id="line_2"]')
    .locator('.codequestion-parsons-item__move--indent').click();
  feedback = await checkAnswer(page, frame);
  correct = await frame.locator('.codequestion-parsons-item--correct').count();
  expect(correct === 4, `Indented correctly must pass, got ${correct} correct`);
  expect(/1\s*\/\s*1|1 von 1/.test(feedback) || /bestanden|passed/i.test(feedback),
    `Expected full score after indenting, got "${feedback}"`);

  await retry(page, frame);
}

/**
 * Touch dragging reorders lines via pointer events (HTML5 drag is mouse-only).
 * @param {import('playwright').Browser} browser Browser instance.
 * @returns {Promise<void>}
 */
async function touchDrag(browser) {
  const folder = 'PythonParsonsTouch';
  writeFixture('H5P.PythonQuestion', folder, 'Parsons per Touch', {
    lines: [
      { code: 'a = 1' },
      { code: 'b = 2' },
      { code: 'print(a + b)' },
    ],
  });
  const { page, frame } = await openPlayer(browser, 'H5P.PythonQuestion', folder);

  const before = await lineIds(frame);
  expect(Array.isArray(before) && before.length === 3, `Expected three lines, got ${JSON.stringify(before)}`);

  await frame.evaluate(() => {
    const items = [...document.querySelectorAll('.codequestion-parsons-item')];
    const source = items[items.length - 1];
    const target = items[0];
    const sourceRect = source.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const x = sourceRect.x + sourceRect.width / 2;
    const opts = (y) => ({
      bubbles: true, pointerType: 'touch', pointerId: 1, clientX: x, clientY: y,
    });
    source.dispatchEvent(new PointerEvent('pointerdown', opts(sourceRect.y + sourceRect.height / 2)));
    for (let step = 1; step <= 6; step += 1) {
      const y = sourceRect.y + (targetRect.y - sourceRect.y) * (step / 6);
      window.dispatchEvent(new PointerEvent('pointermove', opts(y)));
    }
    window.dispatchEvent(new PointerEvent('pointerup', opts(targetRect.y + targetRect.height / 2)));
  });
  await page.waitForTimeout(300);

  const after = await lineIds(frame);
  expect(after[0] === before[before.length - 1],
    `Touch drag must move the last line to the top, got ${JSON.stringify(after)} (was ${JSON.stringify(before)})`);

  // The drag counts as an answer: the check button accepts it.
  await arrange(frame, ['line_0', 'line_1', 'line_2']);
  const feedback = await checkAnswer(page, frame);
  expect(/1\s*\/\s*1|1 von 1/.test(feedback) || /bestanden|passed/i.test(feedback),
    `Expected full score after touch reordering, got "${feedback}"`);

  await retry(page, frame);
}

/**
 * Parsons content served through SQLQuestion renders and grades in the player.
 * @param {import('playwright').Browser} browser Browser instance.
 * @returns {Promise<void>}
 */
async function sqlParsons(browser) {
  const folder = 'SQLParsonsSmoke';
  writeFixture('H5P.SQLQuestion', folder, 'SQL-Parsons', {
    lines: [
      { code: 'SELECT name' },
      { code: 'FROM users' },
      { code: 'ORDER BY name;' },
    ],
  });
  const { page, frame } = await openPlayer(browser, 'H5P.SQLQuestion', folder);

  expect(await frame.locator('.codequestion-parsons-item').count() === 3,
    'SQL Parsons lines must render in the player.');

  await arrange(frame, ['line_0', 'line_1', 'line_2']);
  const feedback = await checkAnswer(page, frame);
  const correct = await frame.locator('.codequestion-parsons-item--correct').count();
  expect(correct === 3, `SQL Parsons must grade the correct order, got ${correct} correct`);
  expect(/1\s*\/\s*1|1 von 1/.test(feedback) || /bestanden|passed/i.test(feedback),
    `Expected full score for the SQL Parsons, got "${feedback}"`);

  await retry(page, frame);
}

/**
 * Parsons content served through AutomataQuestion renders and grades in the
 * player (the subclass defers scoring/checking to CodeQuestion).
 * @param {import('playwright').Browser} browser Browser instance.
 * @returns {Promise<void>}
 */
async function automataParsons(browser) {
  const folder = 'AutomataParsonsSmoke';
  writeFixture('H5P.AutomataQuestion', folder, 'Automaten-Parsons', {
    lines: [
      { code: 'q0 -> q1 : a' },
      { code: 'q1 -> q0 : b' },
      { code: 'q0 accepting' },
    ],
  });
  const { page, frame } = await openPlayer(browser, 'H5P.AutomataQuestion', folder);

  expect(await frame.locator('.codequestion-parsons-item').count() === 3,
    'Automata Parsons lines must render in the player.');
  expect(await frame.locator('.h5p-question-run').count() === 0,
    'Parsons must not offer a run button in AutomataQuestion.');

  await arrange(frame, ['line_0', 'line_1', 'line_2']);
  const feedback = await checkAnswer(page, frame);
  const correct = await frame.locator('.codequestion-parsons-item--correct').count();
  expect(correct === 3, `Automata Parsons must grade the correct order, got ${correct} correct`);
  expect(/1\s*\/\s*1|1 von 1/.test(feedback) || /bestanden|passed/i.test(feedback),
    `Expected full score for the automata Parsons, got "${feedback}"`);

  await retry(page, frame);
}

/**
 * Sort items can be reordered by touch dragging as well (pointer events),
 * since HTML5 drag and drop is mouse-only.
 * @param {import('playwright').Browser} browser Browser instance.
 * @returns {Promise<void>}
 */
async function sortTouchDrag(browser) {
  const folder = 'PythonSortTouch';
  writeFixture('H5P.PythonQuestion', folder, 'Sortieren per Touch', {
    items: [{ text: 'Schritt 1' }, { text: 'Schritt 2' }, { text: 'Schritt 3' }],
  }, 'sortItems');
  const page = await browser.newPage();
  await page.goto(`${baseUrl}/view/H5P.PythonQuestion/${folder}`, { waitUntil: 'load' });
  const iframe = await page.waitForSelector('iframe.h5p-iframe', { timeout: 30000 });
  const frame = await iframe.contentFrame();
  await frame.waitForSelector('.codequestion-sort-item', { timeout: 30000 });

  const ids = () => frame.locator('.codequestion-sort-item')
    .evaluateAll((items) => items.map((item) => item.dataset.itemId));
  const before = await ids();
  expect(before.length === 3, `Expected three sort items, got ${JSON.stringify(before)}`);

  await frame.evaluate(() => {
    const items = [...document.querySelectorAll('.codequestion-sort-item')];
    const source = items[items.length - 1];
    const target = items[0];
    const sourceRect = source.getBoundingClientRect();
    const targetRect = target.getBoundingClientRect();
    const x = sourceRect.x + sourceRect.width / 2;
    const opts = (y) => ({
      bubbles: true, pointerType: 'touch', pointerId: 1, clientX: x, clientY: y,
    });
    source.dispatchEvent(new PointerEvent('pointerdown', opts(sourceRect.y + sourceRect.height / 2)));
    for (let step = 1; step <= 6; step += 1) {
      const y = sourceRect.y + (targetRect.y - sourceRect.y) * (step / 6);
      window.dispatchEvent(new PointerEvent('pointermove', opts(y)));
    }
    window.dispatchEvent(new PointerEvent('pointerup', opts(targetRect.y + targetRect.height / 2)));
  });
  await page.waitForTimeout(300);

  const after = await ids();
  expect(after[0] === before[before.length - 1],
    `Touch drag must move the last item to the top, got ${JSON.stringify(after)} (was ${JSON.stringify(before)})`);

  await page.close();
}

(async () => {
  const browser = await chromium.launch({ headless, executablePath });
  try {
    for (const [name, run] of Object.entries({ indentTask, touchDrag, sortTouchDrag, sqlParsons, automataParsons })) {
      await run(browser);
      console.log(`ok: ${name}`);
    }
    console.log('Parsons variant smoke tests passed.');
  }
  finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error?.stack || String(error));
  process.exitCode = 1;
});
