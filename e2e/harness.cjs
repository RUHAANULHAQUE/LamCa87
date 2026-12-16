'use strict';

/*
 * Shared harness for Lamca's fresh Smoke & E2E suites (Linux & Windows desktop).
 *
 * Default mode launches the real Electron desktop app (with LAMCA_USER_DATA_DIR,
 * custom lamca://app protocol, sandboxed preload bridge, and native menu bar).
 *
 * When running in a headless CI/container environment without an X display, set
 * LAMCA_E2E_URL=http://localhost:3000 to execute all UI flows in headless Chromium
 * (desktop-only IPC/disk assertions are cleanly marked skipped in browser mode).
 */

const { _electron: electron, chromium } = require('playwright-core');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const APP_DIR = path.resolve(__dirname, '..');
const FIXTURES = path.join(__dirname, 'fixtures');
const OUT_ROOT = path.resolve(process.env.LAMCA_E2E_OUT || path.join(APP_DIR, 'e2e-results'));
const PACKAGED = process.env.LAMCA_E2E_EXECUTABLE || null;
const BROWSER_URL = process.env.LAMCA_E2E_URL || null;

const PROBLEM_PATTERN = /\[(error|pageerror)\]|Content Security Policy|Refused/i;

function findChromiumExecutable() {
  if (process.env.LAMCA_CHROMIUM_PATH && fs.existsSync(process.env.LAMCA_CHROMIUM_PATH)) {
    return process.env.LAMCA_CHROMIUM_PATH;
  }
  const roots = ['/ms-playwright', path.join(os.homedir(), '.cache', 'ms-playwright')];
  for (const root of roots) {
    if (!fs.existsSync(root)) continue;
    for (const entry of fs.readdirSync(root)) {
      if (!entry.startsWith('chromium')) continue;
      const candidates = [
        path.join(root, entry, 'chrome-linux', 'chrome'),
        path.join(root, entry, 'chrome-linux64', 'chrome'),
        path.join(root, entry, 'chrome-headless-shell-linux64', 'chrome-headless-shell'),
        path.join(root, entry, 'chrome-win', 'chrome.exe'),
      ];
      for (const candidate of candidates) {
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  return undefined;
}

function exitSoon() {
  setTimeout(() => process.exit(), 2000).unref();
}

function exitOf(app) {
  const proc = app.process();
  return new Promise((resolve) => {
    if (proc.exitCode !== null || proc.signalCode !== null) return resolve();
    proc.once('exit', resolve);
    setTimeout(resolve, 15000).unref();
  });
}

function createRun(name) {
  const out = path.join(OUT_ROOT, name);
  fs.mkdirSync(out, { recursive: true });
  const results = [];
  const logs = [];
  const isBrowserMode = Boolean(BROWSER_URL);

  const run = {
    out,
    isBrowserMode,
    fixture: (file) => path.join(FIXTURES, file),

    check(label, ok, detail = '') {
      results.push({ label, ok: Boolean(ok), skipped: false });
      console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}${detail ? `  (${detail})` : ''}`);
    },

    skip(label, reason = 'desktop-only') {
      results.push({ label, ok: true, skipped: true });
      console.log(`SKIP  ${label}  (${reason})`);
    },

    tempDir(prefix) {
      return fs.mkdtempSync(path.join(os.tmpdir(), `lamca-${prefix}-`));
    },

    async launch(label, { dataDir, downloadsDir = null, env = {}, seedLocalStorage = null } = {}) {
      if (isBrowserMode) {
        const executablePath = findChromiumExecutable();
        const browser = await chromium.launch({
          executablePath,
          headless: true,
          args: [
            '--use-gl=angle',
            '--use-angle=swiftshader',
            '--enable-unsafe-swiftshader',
            '--no-sandbox',
          ],
        });
        const context = await browser.newContext({
          viewport: { width: 1440, height: 900 },
          acceptDownloads: true,
        });
        const page = await context.newPage();
        page.on('console', (m) => logs.push(`${label} [${m.type()}] ${m.text()}`));
        page.on('pageerror', (e) => logs.push(`${label} [pageerror] ${e.message}`));
        if (seedLocalStorage) {
          await page.addInitScript((entries) => {
            for (const [k, v] of Object.entries(entries)) {
              window.localStorage.setItem(k, v);
            }
          }, seedLocalStorage);
        }
        await page.goto(BROWSER_URL, { waitUntil: 'load', timeout: 20000 });
        await page.waitForTimeout(300);
        return { app: browser, context, page, isBrowser: true };
      }

      const app = await electron.launch({
        executablePath: PACKAGED ?? require('electron'),
        args: [
          '--use-angle=swiftshader',
          '--enable-unsafe-swiftshader',
          '--no-sandbox',
          ...(PACKAGED ? [] : [APP_DIR]),
        ],
        env: { ...process.env, LAMCA_USER_DATA_DIR: dataDir, ...env },
      });
      await app.evaluate(({ shell }) => {
        globalThis.lamcaOpenedOutside = [];
        shell.openExternal = async (url) => {
          globalThis.lamcaOpenedOutside.push(url);
        };
        shell.openPath = async (target) => {
          globalThis.lamcaOpenedOutside.push(target);
          return '';
        };
        shell.showItemInFolder = (target) => {
          globalThis.lamcaOpenedOutside.push(target);
        };
      });
      const page = await app.firstWindow();
      page.on('console', (m) => logs.push(`${label} [${m.type()}] ${m.text()}`));
      page.on('pageerror', (e) => logs.push(`${label} [pageerror] ${e.message}`));
      await page.waitForLoadState('load');
      await page.setViewportSize({ width: 1440, height: 900 }).catch(() => {});
      if (downloadsDir) {
        await app.evaluate(({ session }, dir) => {
          session.defaultSession.on('will-download', (_event, item) => {
            item.setSavePath(`${dir}/${item.getFilename()}`);
          });
        }, downloadsDir);
      }
      return { app, context: null, page, isBrowser: false };
    },

    async openTopic(page, name) {
      const panelTitle = page.getByTestId('inspector-node-title');
      const findInput = page.getByTestId('map-search-input');
      if ((await findInput.count()) === 0) {
        await page.getByTestId('map-dock-search-btn').click();
      }
      await findInput.fill(name);
      await page
        .getByTestId('map-search-results')
        .getByRole('button')
        .filter({ has: page.getByText(name, { exact: true }) })
        .first()
        .click();
      await panelTitle.waitFor({ timeout: 8000 });
      await page.waitForTimeout(300);
      const title = (await panelTitle.textContent())?.trim();
      if (title !== name) throw new Error(`Expected "${name}" open, got "${title}"`);
    },

    async walkTour(page) {
      const tour = page.getByTestId('tutorial-modal');
      const steps = [];
      for (let i = 0; i < 12; i += 1) {
        steps.push({
          counter: (await tour.getByTestId('tutorial-step-count').textContent()).trim(),
          title: (await tour.locator('#tutorial-title').textContent()).trim(),
        });
        if ((await page.getByTestId('tutorial-finish-btn').count()) > 0) break;
        await page.getByTestId('tutorial-next-btn').click();
      }
      await page.getByTestId('tutorial-finish-btn').click();
      await tour.waitFor({ state: 'detached' });
      return steps;
    },

    openedOutside(app) {
      return app.evaluate(() => globalThis.lamcaOpenedOutside);
    },

    async clickMenu(app, menuLabel, itemLabel) {
      await app.evaluate(
        ({ Menu }, [m, i]) => {
          const menu = Menu.getApplicationMenu().items.find((x) => x.label === m);
          const item = menu?.submenu?.items.find((x) => x.label === i);
          if (!item) throw new Error(`Menu item not found: ${m} > ${i}`);
          item.click();
        },
        [menuLabel, itemLabel]
      );
    },

    async quit(handle) {
      if (!handle) return;
      if (handle.isBrowser) {
        await handle.app.close().catch(() => {});
        return;
      }
      const app = handle.app ?? handle;
      const exited = exitOf(app);
      app.close().catch(() => {});
      await exited;
    },

    async closeWindow(handle) {
      if (handle.isBrowser) {
        await handle.page.close().catch(() => {});
        await handle.app.close().catch(() => {});
        return;
      }
      const app = handle.app ?? handle;
      const exited = exitOf(app);
      await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].close());
      await exited;
    },

    async shot(page, file) {
      await page.screenshot({ path: path.join(out, `${file}.png`) }).catch(() => {});
    },

    finish({ expected = [] } = {}) {
      const problems = logs.filter(
        (line) => PROBLEM_PATTERN.test(line) && !expected.some((pattern) => pattern.test(line))
      );
      fs.writeFileSync(path.join(out, 'console.log'), logs.join('\n'));
      run.check('no unexpected console or page errors', problems.length === 0, problems.slice(0, 6).join(' | '));
      const executed = results.filter((r) => !r.skipped);
      const failed = executed.filter((r) => !r.ok).length;
      const skipped = results.filter((r) => r.skipped).length;
      console.log(
        `\n${name}: ${executed.length - failed}/${executed.length} checks passed` +
          (skipped ? ` (${skipped} desktop-only skipped)` : '') +
          '.'
      );
      process.exitCode = failed ? 1 : 0;
      exitSoon();
    },

    crashed(err) {
      console.error(`${name} stopped early:`, err);
      fs.writeFileSync(path.join(out, 'console.log'), logs.join('\n'));
      process.exitCode = 2;
      exitSoon();
    },
  };

  return run;
}

/** Builds a clean schemaVersion 5 big map fixture (no removed checklist/targetMinutes fields). */
function buildBigMapData(skillCount, subjectCount, resourceCount) {
  const now = '2026-12-14T12:00:00.000Z';
  const skills = [];
  const subjects = [];
  const resources = [];
  const learnFirstLinks = [];
  for (let s = 0; s < skillCount; s += 1) {
    skills.push({ id: `sk${s}`, tabId: 'big', name: `Skill ${s}`, createdAt: now });
    for (let j = 0; j < subjectCount; j += 1) {
      const subjectId = `su${s}-${j}`;
      subjects.push({
        id: subjectId,
        tabId: 'big',
        skillId: `sk${s}`,
        name: `Subject ${s}-${j}`,
        createdAt: now,
      });
      for (let r = 0; r < resourceCount; r += 1) {
        resources.push({
          id: `r${s}-${j}-${r}`,
          tabId: 'big',
          subjectId,
          skillId: `sk${s}`,
          name: `Res ${s}-${j}-${r}`,
          status: 'not_started',
          timeSpentMinutes: 0,
          timeLogs: [],
          links: [],
          referenceNotes: '',
          lastStudiedAt: null,
          lastDocId: null,
          createdAt: now,
        });
      }
      if (j > 0) {
        learnFirstLinks.push({
          id: `l${s}-${j}`,
          tabId: 'big',
          firstId: `subject:su${s}-${j}`,
          thenId: `subject:su${s}-${j - 1}`,
          createdAt: now,
        });
      }
    }
    if (s > 0) {
      learnFirstLinks.push({
        id: `ls${s}`,
        tabId: 'big',
        firstId: `skill:sk${s}`,
        thenId: `skill:sk${s - 1}`,
        createdAt: now,
      });
    }
  }
  return {
    schemaVersion: 5,
    activeTabId: 'big',
    tabs: [{ id: 'big', name: 'Big map', createdAt: now }],
    skills,
    subjects,
    resources,
    learnFirstLinks,
    docLinks: [],
    boardDocs: [],
    docBoardPositions: {},
  };
}

function writeBigMap(dataDir, skillCount, subjectCount, resourceCount) {
  const data = buildBigMapData(skillCount, subjectCount, resourceCount);
  fs.mkdirSync(path.join(dataDir, 'data'), { recursive: true });
  fs.writeFileSync(path.join(dataDir, 'data', 'workspace.json'), JSON.stringify(data));
  return {
    skills: data.skills.length,
    subjects: data.subjects.length,
    resources: data.resources.length,
    data,
  };
}

module.exports = { createRun, buildBigMapData, writeBigMap };
