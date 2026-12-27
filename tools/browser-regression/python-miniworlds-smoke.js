const { chromium } = require('playwright');

const base = process.env.H5P_BASE_URL || 'http://127.0.0.1:8080';

(async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.goto(new URL('/view/H5P.PythonQuestion/' + (process.env.H5P_FOCUS_CONTENT_ID || 'miniworlds-basic'), base).href);
    const frame = await (await page.waitForSelector('iframe.h5p-iframe')).contentFrame();
    for (let run = 1; run <= 2; run++) {
      await frame.locator('#runButton').click();
      await frame.locator('#stopButton').waitFor({ state: 'visible' });
      // The bundled example draws a red actor on a grey background. A mounted
      // canvas alone does not prove that SDL drew a frame.
      await frame.waitForFunction(() => {
        const canvas = document.querySelector('canvas.pyodide-sdl-canvas');
        if (!canvas || !canvas.offsetWidth || canvas.width < 40 || canvas.height < 40) return false;
        const ctx = canvas.getContext('2d');
        const [r, g, b] = ctx.getImageData(20, 20, 1, 1).data;
        return r > 200 && g < 50 && b < 50;
      }, null, { timeout: 90000, polling: 150 });
      await frame.locator('#stopButton').click();
      await frame.locator('#runButton').waitFor({ state: 'visible' });
      console.log(`Miniworlds rendered and stopped on run ${run}.`);
    }
  }
  finally {
    await browser.close();
  }
})().catch((error) => { console.error(error); process.exitCode = 1; });
