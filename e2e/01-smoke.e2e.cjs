'use strict';

// Suite 01 — Smoke Test: cold boot, sandbox & protocol checks, blank onboarding,
// sample study map, 3D/Docs/Calendar navigation, Warm Paper <-> Dark Sketchbook toggle,
// tutorial walkthrough, and clean shutdown.

const { createRun } = require('./harness.cjs');

const run = createRun('01-smoke');
const dataDir = run.tempDir('smoke');

(async () => {
  const handle = await run.launch('smoke', { dataDir });
  const { page } = handle;

  if (!run.isBrowserMode) {
    run.check('loads from private lamca://app protocol', page.url().startsWith('lamca://app/'), page.url());
    run.check('desktop bridge window.lamca.isDesktop is exposed', await page.evaluate(() => Boolean(window.lamca?.isDesktop)));
    run.check(
      'Node.js globals are isolated from renderer',
      await page.evaluate(() => typeof require === 'undefined' && typeof process === 'undefined')
    );
  } else {
    run.skip('loads from private lamca://app protocol');
    run.skip('desktop bridge window.lamca.isDesktop is exposed');
    run.skip('Node.js globals are isolated from renderer');
  }

  // Blank onboarding screen appears without auto-popping tutorial
  await page.getByTestId('blank-onboarding-view').waitFor({ timeout: 15000 });
  run.check('blank onboarding screen renders on fresh profile', true);
  run.check('tutorial modal does not auto-open', (await page.getByTestId('tutorial-modal').count()) === 0);
  run.check('Add Skill button is hidden while map is empty', (await page.getByTestId('topbar-add-skill-btn').count()) === 0);

  // Help tour opens and walks 5 steps
  await page.getByTestId('topbar-help-btn').click();
  await page.getByTestId('tutorial-modal').waitFor({ timeout: 5000 });
  const steps = await run.walkTour(page);
  run.check(
    'tutorial walks through 5 steps cleanly',
    steps.length === 5 && steps[0].counter === '1 / 5',
    steps.map((s) => `${s.counter} ${s.title}`).join(' | ')
  );

  // One-click sample map populates 3D map, Docs board, and Calendar
  await page.getByTestId('load-sample-map-btn').click();
  await page.getByTestId('knowledge-graph-3d-canvas').waitFor({ timeout: 15000 });
  await page.waitForTimeout(600);
  await run.shot(page, '01-3d-warm-paper');
  run.check('sample study map renders 3D canvas', (await page.getByTestId('knowledge-graph-3d-canvas').count()) === 1);
  run.check('Add Skill button appears once map has content', (await page.getByTestId('topbar-add-skill-btn').count()) === 1);

  // Theme toggle: Warm Paper <-> Dark Sketchbook
  const initialDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
  await page.getByTestId('topbar-theme-btn').click();
  await page.waitForTimeout(250);
  const toggledDark = await page.evaluate(() => document.documentElement.classList.contains('dark'));
  run.check('theme toggle switches between Warm Paper and Dark Sketchbook', initialDark === false && toggledDark === true);
  await run.shot(page, '02-3d-dark-sketchbook');
  await page.getByTestId('topbar-theme-btn').click();
  await page.waitForTimeout(250);
  const backToPaper = await page.evaluate(() => !document.documentElement.classList.contains('dark'));
  run.check('theme toggle switches back to Warm Paper', backToPaper);

  // Navigate to Free-Flowing Docs Board
  await page.getByTestId('mode-documents-btn').click();
  await page.getByTestId('freeform-doc-board').waitFor({ timeout: 8000 });
  await page.waitForTimeout(300);
  await run.shot(page, '03-docs-board');
  const cardCount = await page.locator('[data-doc-card="true"]').count();
  run.check('Docs board displays sample web docs & topic links', cardCount >= 4, `${cardCount} cards`);

  // Navigate to Study Calendar
  await page.getByTestId('mode-calendar-btn').click();
  await page.getByTestId('study-calendar-view').waitFor({ timeout: 8000 });
  await page.waitForTimeout(300);
  await run.shot(page, '04-calendar');
  run.check('Study Calendar renders selected day detail panel', (await page.getByTestId('calendar-day-detail').count()) === 1);

  // Return to 3D Map and verify zero resource milestones/checklists exist
  await page.getByTestId('mode-3d-btn').click();
  await page.getByTestId('knowledge-graph-3d-canvas').waitFor({ timeout: 8000 });
  await run.openTopic(page, 'Citric Acid Cycle');
  const cardText = await page.getByTestId('resource-card').textContent();
  run.check(
    'ResourceCard has no milestones/checklist clutter',
    !/milestone|checklist|target minutes/i.test(cardText ?? ''),
    (cardText ?? '').slice(0, 80)
  );

  await run.quit(handle);
  run.finish();
})().catch((err) => run.crashed(err));
