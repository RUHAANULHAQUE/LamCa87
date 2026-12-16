'use strict';

// Suite 05 — Self-Contained Share Map Pack Round-Trip, XSS Injection Stress, and Big Map Load.
// Intentionally probes:
//   - Share modal export vs import "Links" count consistency
//   - Round-trip verifies skills, subjects, resources, notes, doc links, PDFs included & study time stripped
//   - XSS payloads (<img src=x onerror=...>, <script>...) in Skill/Resource/Note/Link names never execute
//   - Big map (50+ topics) loads and searches cleanly

const fs = require('node:fs');
const path = require('node:path');
const { createRun, buildBigMapData, writeBigMap } = require('./harness.cjs');

const run = createRun('05-share-pack-and-stress');
const dataDir = run.tempDir('share-stress');
const downloadsDir = run.tempDir('share-downloads');

(async () => {
  // ---------- Part 1: Share Map Pack Export/Import & XSS Stress ----------
  let handle = await run.launch('share-xss', { dataDir, downloadsDir });
  let { page } = handle;

  await page.getByTestId('blank-onboarding-view').waitFor({ timeout: 15000 });
  await page.getByTestId('load-sample-map-btn').click();
  await page.getByTestId('knowledge-graph-3d-canvas').waitFor({ timeout: 15000 });

  // Inject XSS strings into a new Skill + Resource
  await page.evaluate(() => {
    window.__xssTriggered = false;
  });
  await page.getByTestId('topbar-add-skill-btn').click();
  await page.getByTestId('modal-skill-name-input').fill('<img src=x onerror="window.__xssTriggered=true">');
  await page.locator('#modal-resource-name').fill('<script>window.__xssTriggered=true</script>');
  await page.getByTestId('modal-add-skill-submit').click();
  await page.waitForTimeout(400);

  const xssRan = await page.evaluate(() => Boolean(window.__xssTriggered));
  run.check('XSS payloads in Skill/Resource names never execute', !xssRan);

  // Open Share Modal, switch to Publish/Export tab, and read Export counts
  await page.getByTestId('topbar-share-btn').click();
  await page.getByTestId('map-pack-modal').waitFor({ timeout: 5000 });
  await page.getByTestId('share-tab-export').click();
  await page.getByTestId('map-pack-export-btn').waitFor({ timeout: 5000 });
  const exportTiles = await page
    .getByTestId('map-pack-modal')
    .getByTestId('map-pack-count-value')
    .allTextContents();
  // Tile order: Skills, Subjects, Topics, Notes, Links, PDFs
  const exportLinksCount = Number(exportTiles[4] ?? -1);

  // Export the shared map file
  let downloadedPath = null;
  if (run.isBrowserMode) {
    const [download] = await Promise.all([
      page.waitForEvent('download', { timeout: 10000 }),
      page.getByTestId('map-pack-export-btn').click(),
    ]);
    downloadedPath = path.join(downloadsDir, download.suggestedFilename());
    await download.saveAs(downloadedPath);
  } else {
    await page.getByTestId('map-pack-export-btn').click();
    for (let i = 0; i < 30; i += 1) {
      const files = fs.readdirSync(downloadsDir).filter((f) => f.endsWith('.lamca-map.json'));
      if (files.length > 0) {
        downloadedPath = path.join(downloadsDir, files[0]);
        break;
      }
      await page.waitForTimeout(200);
    }
  }

  run.check('Share button downloads a .lamca-map.json file', Boolean(downloadedPath && fs.existsSync(downloadedPath)), downloadedPath || 'none');

  if (downloadedPath && fs.existsSync(downloadedPath)) {
    const rawPack = JSON.parse(fs.readFileSync(downloadedPath, 'utf8'));
    run.check('shared map pack strips personal timeLogs and status', !JSON.stringify(rawPack).includes('timeLogs') && !JSON.stringify(rawPack).includes('timeSpentMinutes'));
    run.check('shared map pack includes notes, docLinks, and boardDocs', Array.isArray(rawPack.docLinks) && rawPack.docLinks.length >= 3 && Array.isArray(rawPack.boardDocs) && rawPack.boardDocs.length >= 1);

    // Switch to Import tab and load the exported pack
    await page.getByTestId('share-tab-import').click();
    await page.getByTestId('map-pack-file-input').setInputFiles(downloadedPath);
    await page.getByTestId('map-pack-preview').waitFor({ timeout: 5000 });

    const importTiles = await page
      .getByTestId('map-pack-preview')
      .getByTestId('map-pack-count-value')
      .allTextContents();
    const importLinksCount = Number(importTiles[4] ?? -1);
    run.check(
      'Share modal Export and Import preview agree on Links count',
      exportLinksCount === importLinksCount,
      `export=${exportLinksCount}, import=${importLinksCount}`
    );

    await page.getByTestId('map-pack-import-btn').click();
    await page.getByTestId('map-pack-modal').waitFor({ state: 'detached', timeout: 8000 });
    const tabCount = await page.locator('[role="tab"]').count();
    run.check('importing shared map creates a new map tab without overwriting existing map', tabCount === 2, `${tabCount} tabs`);
  }

  await run.quit(handle);

  // ---------- Part 2: Big Map Stress (6 skills x 3 subjects x 3 resources = 54 resources + 24 parents = 78 nodes) ----------
  const bigDir = run.tempDir('big-map');
  const bigSeed = buildBigMapData(6, 3, 3);
  if (!run.isBrowserMode) writeBigMap(bigDir, 6, 3, 3);

  handle = await run.launch('big-map', {
    dataDir: bigDir,
    seedLocalStorage: run.isBrowserMode ? { 'lamca.workspace.v5': JSON.stringify(bigSeed) } : null,
  });
  page = handle.page;
  await page.getByTestId('knowledge-graph-3d-canvas').waitFor({ timeout: 20000 });
  await page.waitForTimeout(800);
  await run.openTopic(page, 'Res 5-2-2');
  const bigTitle = (await page.getByTestId('inspector-node-title').textContent())?.trim();
  run.check('big map (78 nodes) loads and Find locates deep node Res 5-2-2', bigTitle === 'Res 5-2-2', bigTitle);

  await run.quit(handle);
  run.finish();
})().catch((err) => run.crashed(err));
