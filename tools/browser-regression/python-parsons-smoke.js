/*
 * Parsons smoke tests: slot grading in the real player and the block
 * suggestion in the real H5P editor. Writes its own content fixtures, so it
 * runs against a plain `invoke serve` without prepared content.
 *
 *   node tools/browser-regression/python-parsons-smoke.js
 *   H5P_CHROMIUM_PATH=/usr/bin/chromium H5P_HEADED=1 node ...
 */
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require('playwright');

const baseUrl = process.env.H5P_BASE_URL || 'http://127.0.0.1:8080';
const machineName = process.env.H5P_MACHINE_NAME || 'H5P.PythonQuestion';
const contentRoot = path.resolve(__dirname, '../../../../content');
const executablePath = process.env.H5P_CHROMIUM_PATH || undefined;
const headless = process.env.H5P_HEADED !== '1';

const expect = (condition, message) => {
  if (!condition) throw new Error(message);
};
const normalize = (text) => String(text || '').replace(/\s+/g, ' ').trim();

const DEPENDENCIES = [
  ['FontAwesome', 4, 5],
  ['H5P.Transition', 1, 0],
  ['H5P.FontIcons', 1, 0],
  ['jQuery.ui', 1, 10],
  ['H5P.JoubelUI', 1, 3],
  ['H5P.Components', 1, 0],
  ['H5P.Question', 1, 5],
  ['H5P.LibCodeTools', 6, 106],
  ['H5P.CodeQuestion', 6, 146],
  ['H5P.PythonQuestion', 6, 183],
];

/**
 * Writes a Parsons content fixture below the served content directory.
 * @param {string} folder Content folder name.
 * @param {string} title Human readable title.
 * @param {Array<object>} lines Parsons lines with optional block label.
 * @returns {void}
 */
function writeFixture(folder, title, lines) {
  const target = path.join(contentRoot, folder);
  fs.mkdirSync(target, { recursive: true });
  fs.writeFileSync(path.join(target, 'h5p.json'), JSON.stringify({
    title,
    language: 'de',
    mainLibrary: machineName,
    license: 'U',
    defaultLanguage: 'de',
    embedTypes: ['iframe'],
    preloadedDependencies: DEPENDENCIES.map(([name, majorVersion, minorVersion]) => ({
      machineName: name, majorVersion, minorVersion,
    })),
  }));
  fs.writeFileSync(path.join(target, 'content.json'), JSON.stringify({
    contentType: 'text_only',
    editorSettings: { instructions: 'Ordne die Codezeilen zu einem lauffähigen Programm.' },
    gradingSettings: {
      gradingMethod: 'parsons',
      parsons: { lines, explanation: 'Die Zuweisungen sind unabhängig voneinander.' },
    },
    advancedOptions: { showConsole: true, enableSaveLoadButtons: false },
  }, null, 2));
}

/**
 * Reads the line ids in their current display order.
 * @param {import('playwright').Frame} frame H5P frame.
 * @returns {Promise<string[]>} Line ids from top to bottom.
 */
function lineIds(frame) {
  return frame.locator('.codequestion-parsons-item')
    .evaluateAll((items) => items.map((item) => item.dataset.lineId));
}

/**
 * Reorders the lines by clicking the keyboard-accessible move buttons.
 * @param {import('playwright').Frame} frame H5P frame.
 * @param {string[]} target Desired line ids.
 * @returns {Promise<void>}
 */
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

/**
 * Opens a content view and waits for the Parsons list.
 * @param {import('playwright').Browser} browser Browser instance.
 * @param {string} folder Content folder name.
 * @returns {Promise<{page: import('playwright').Page, frame: import('playwright').Frame}>} Page and H5P frame.
 */
async function openPlayer(browser, folder) {
  const page = await browser.newPage();
  await page.goto(`${baseUrl}/view/${machineName}/${folder}`, { waitUntil: 'load' });
  const iframe = await page.waitForSelector('iframe.h5p-iframe', { timeout: 30000 });
  const frame = await iframe.contentFrame();
  await frame.waitForSelector('.codequestion-parsons-item', { timeout: 30000 });

  return { page, frame };
}

/**
 * Checks the current arrangement and returns the feedback text.
 * @param {import('playwright').Page} page Browser page.
 * @param {import('playwright').Frame} frame H5P frame.
 * @returns {Promise<string>} Visible feedback text.
 */
async function checkAnswer(page, frame) {
  await frame.locator('.h5p-question-check-answer').click();
  await frame.waitForSelector('.h5p-question-retry', { timeout: 15000 });
  await page.waitForTimeout(300);

  return normalize(await frame.locator('.h5p-question-feedback').textContent());
}

/**
 * Retries and returns whether the lines are editable again.
 * @param {import('playwright').Page} page Browser page.
 * @param {import('playwright').Frame} frame H5P frame.
 * @returns {Promise<void>}
 */
async function retry(page, frame) {
  await frame.locator('.h5p-question-retry').click();
  await frame.waitForSelector('.h5p-question-check-answer', { state: 'visible', timeout: 15000 });
  await page.waitForTimeout(300);
  const correctMarks = await frame.locator('.codequestion-parsons-item--correct').count();
  const incorrectMarks = await frame.locator('.codequestion-parsons-item--incorrect').count();
  expect(correctMarks === 0 && incorrectMarks === 0, 'Retry must clear the line feedback.');
  expect(await frame.locator('.codequestion-parsons-item').first()
    .locator('.codequestion-parsons-item__move--down').isEnabled(), 'Retry must unlock the lines.');
}

/**
 * Identical code lines may be swapped without losing points.
 * @param {import('playwright').Browser} browser Browser instance.
 * @returns {Promise<void>}
 */
async function identicalLines(browser) {
  const folder = 'PythonParsonsDuplicates';
  writeFixture(folder, 'Parsons mit gleichen Zeilen', [
    { code: 'for i in range(2):' },
    { code: '    pass' },
    { code: '    pass' },
    { code: 'print(i)' },
  ]);
  const { page, frame } = await openPlayer(browser, folder);

  await arrange(frame, ['line_0', 'line_2', 'line_1', 'line_3']);
  const feedback = await checkAnswer(page, frame);
  const correct = await frame.locator('.codequestion-parsons-item--correct').count();

  expect(correct === 4, `Expected four correct lines, got ${correct}`);
  expect(/1\s*\/\s*1|1 von 1/.test(feedback) || /bestanden|passed/i.test(feedback),
    `Expected full score for swapped identical lines, got "${feedback}"`);
}

/**
 * A block may be arranged freely but must keep its position; an invalid order
 * must still fail.
 * @param {import('playwright').Browser} browser Browser instance.
 * @returns {Promise<void>}
 */
async function interchangeableBlock(browser) {
  const folder = 'PythonParsonsSmoke';
  writeFixture(folder, 'Parsons mit Block', [
    { code: 'a = 1', orderGroup: 'block_1' },
    { code: 'b = 2', orderGroup: 'block_1' },
    { code: 'print(a, b)' },
  ]);
  const { page, frame } = await openPlayer(browser, folder);

  await arrange(frame, ['line_1', 'line_0', 'line_2']);
  const successText = await checkAnswer(page, frame);
  const swappedCorrect = await frame.locator('.codequestion-parsons-item--correct').count();
  expect(swappedCorrect === 3,
    `A swapped block must be accepted, got ${swappedCorrect} correct lines`);
  const explanation = normalize(await frame.locator('.codequestion-parsons').textContent());
  expect(/unabhängig voneinander/.test(explanation), 'Expected the authored explanation after checking.');

  await retry(page, frame);
  await arrange(frame, ['line_2', 'line_0', 'line_1']);
  const failedText = await checkAnswer(page, frame);
  const failedCorrect = await frame.locator('.codequestion-parsons-item--correct').count();
  const failedIncorrect = await frame.locator('.codequestion-parsons-item--incorrect').count();

  expect(failedCorrect === 0 && failedIncorrect === 3,
    `Expected three wrong lines, got ${failedCorrect} correct and ${failedIncorrect} wrong`);
  expect(failedText !== successText, 'A wrong order must not report the success text.');
}

/**
 * Feedback after a check reports the longest correct run, not positions: in a
 * rotation only the misplaced line is wrong, but the check still fails.
 * @param {import('playwright').Browser} browser Browser instance.
 * @returns {Promise<void>}
 */
async function rotationFeedback(browser) {
  const folder = 'PythonParsonsRotation';
  writeFixture(folder, 'Parsons mit Rotation', [
    { code: 'a = 1' },
    { code: 'b = 2' },
    { code: 'c = 3' },
    { code: 'print(a, b, c)' },
  ]);
  const { page, frame } = await openPlayer(browser, folder);

  await arrange(frame, ['line_3', 'line_0', 'line_1', 'line_2']);
  const feedback = await checkAnswer(page, frame);
  const correct = await frame.locator('.codequestion-parsons-item--correct').count();
  const incorrect = await frame.locator('.codequestion-parsons-item--incorrect').count();

  expect(correct === 3 && incorrect === 1,
    `Expected three lines in the longest correct run, got ${correct} correct and ${incorrect} wrong`);
  expect(/nicht bestanden|you failed/i.test(feedback), `A rotation must still fail the check, got "${feedback}"`);

  await retry(page, frame);
}

/**
 * The editor assistant finds interchangeable lines, applies block labels, and
 * the saved content accepts the swapped order in the player.
 * @param {import('playwright').Browser} browser Browser instance.
 * @returns {Promise<void>}
 */
async function editorBlocks(browser) {
  const folder = 'PythonParsonsUnlabelled';
  writeFixture(folder, 'Parsons ohne Block', [
    { code: 'a = 1' },
    { code: 'b = 2' },
    { code: 'print(a, b)' },
  ]);

  const page = await browser.newPage();
  await page.goto(`${baseUrl}/edit/${machineName}/${folder}`, { waitUntil: 'load' });
  await page.waitForTimeout(4000);

  let frame = null;
  for (const candidate of page.frames()) {
    if (await candidate.locator('.python-task-assistant').count().catch(() => 0)) {
      frame = candidate;
      break;
    }
  }
  expect(frame !== null, 'Task assistant widget not found in the editor frame.');

  const assistant = frame.locator('.python-task-assistant');
  const output = assistant.locator('div[aria-live="polite"]');
  const check = assistant.locator('button')
    .filter({ hasText: /Check task|Aufgabe und Musterlösung/ }).first();
  const hintText = async () => (await output.locator('p').allTextContents()).join(' ');

  await check.click();
  await page.waitForTimeout(2500);
  const hint = normalize(await hintText());
  expect(/interchangeable assignments|vertauschbare Zuweisungen/i.test(hint),
    `Expected the block suggestion, got "${hint}"`);

  await output.locator('button')
    .filter({ hasText: /Apply interchangeable|Austauschbare Blöcke/ }).first().click();
  await page.waitForTimeout(2500);
  const applied = normalize(await output.textContent());
  expect(/Blocks applied|Blöcke übernommen/i.test(applied),
    `Expected the applied confirmation, got "${applied}"`);

  await check.click();
  await page.waitForTimeout(2500);
  const rechecked = normalize(await hintText());
  expect(!/interchangeable assignments|vertauschbare Zuweisungen/i.test(rechecked),
    `The suggestion must disappear after applying, got "${rechecked}"`);

  const saved = page.waitForResponse((response) => response.request().method() === 'POST'
    && response.url().includes('/edit/'), { timeout: 30000 });
  await page.locator('#saveButton').click();
  await saved;
  await page.waitForTimeout(1000);

  const stored = JSON.parse(fs.readFileSync(path.join(contentRoot, folder, 'content.json'), 'utf-8'));
  const labels = (stored.gradingSettings?.parsons?.lines || []).map((line) => line.orderGroup);
  expect(labels[0] === labels[1] && labels[0] && !labels[2],
    `Expected a saved block label on the first two lines, got ${JSON.stringify(labels)}`);

  await page.close();

  const player = await openPlayer(browser, folder);
  await arrange(player.frame, ['line_1', 'line_0', 'line_2']);
  await checkAnswer(player.page, player.frame);
  const correct = await player.frame.locator('.codequestion-parsons-item--correct').count();
  expect(correct === 3, `Saved block must accept the swapped order, got ${correct} correct lines`);
}

(async () => {
  const browser = await chromium.launch({ headless, executablePath });
  try {
    for (const [name, run] of Object.entries({ identicalLines, interchangeableBlock, rotationFeedback, editorBlocks })) {
      await run(browser);
      console.log(`ok: ${name}`);
    }
    console.log('Parsons smoke tests passed.');
  }
  finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error?.stack || String(error));
  process.exitCode = 1;
});
