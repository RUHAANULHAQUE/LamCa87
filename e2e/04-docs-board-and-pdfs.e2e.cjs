'use strict';

// Suite 04 — Free-Flowing Docs Board, PDFs, Drag-vs-Click, Doc-to-Doc Linking, and URL Safety.
// Intentionally probes:
//   - Dragging a doc card must NOT trigger click / open the context drawer
//   - Adding hostile URLs (javascript:80/alert(1), file:///etc/passwd) must be rejected
//   - Attaching a real PDF, searching inside it, opening viewer, and turning pages

const { createRun } = require('./harness.cjs');

const run = createRun('04-docs-board-and-pdfs');
const dataDir = run.tempDir('docs-pdfs');

(async () => {
  const handle = await run.launch('docs-pdfs', { dataDir });
  const { page } = handle;

  await page.getByTestId('blank-onboarding-view').waitFor({ timeout: 15000 });
  await page.getByTestId('load-sample-map-btn').click();
  await page.getByTestId('knowledge-graph-3d-canvas').waitFor({ timeout: 15000 });

  // Open Free-Flowing Docs Board
  await page.getByTestId('mode-documents-btn').click();
  await page.getByTestId('freeform-doc-board').waitFor({ timeout: 8000 });

  // 1. Adversarial check: drag a card 120px and release — it should move WITHOUT opening the context drawer!
  const card = page.getByTestId('doc-card-doc:bdoc-formula');
  await card.waitFor({ timeout: 5000 });
  const boxBefore = await card.boundingBox();
  if (boxBefore) {
    await page.mouse.move(boxBefore.x + 60, boxBefore.y + 30);
    await page.mouse.down();
    await page.mouse.move(boxBefore.x + 180, boxBefore.y + 90, { steps: 10 });
    await page.mouse.up();
    await page.waitForTimeout(300);
    const boxAfter = await card.boundingBox();
    const movedEnough = Boolean(boxAfter && Math.hypot(boxAfter.x - boxBefore.x, boxAfter.y - boxBefore.y) > 40);
    run.check('dragging a doc card updates its position on the board', movedEnough);
    const drawerOpenedAfterDrag = (await page.getByTestId('doc-context-drawer').count()) > 0;
    run.check('dragging a doc card does NOT accidentally trigger click/open drawer', !drawerOpenedAfterDrag);
    if (drawerOpenedAfterDrag) {
      await page.keyboard.press('Escape');
      await page.waitForTimeout(150);
    }
  }

  // 2. Adversarial check: hostile URL scheme on Add Web Doc must be rejected, not mutated into fake https://
  const cardsBeforeHostile = await page.locator('[data-doc-card="true"]').count();
  await page.getByTestId('add-board-doc-btn').click();
  const addForm = page.getByTestId('add-board-doc-form');
  await addForm.locator('input').nth(0).fill('Evil File Link');
  await addForm.locator('input').nth(1).fill('file:///etc/passwd');
  await addForm.getByRole('button', { name: 'Pin to board' }).click();
  await page.waitForTimeout(250);
  const cardsAfterHostile = await page.locator('[data-doc-card="true"]').count();
  run.check(
    'Add Web Doc rejects dangerous file:/// URL scheme instead of saving mutated link',
    cardsAfterHostile === cardsBeforeHostile,
    `cards before=${cardsBeforeHostile}, after=${cardsAfterHostile}`
  );

  // 3. Attach real PDF fixture (e2e/fixtures/biology-notes.pdf) via Docs board
  await page.getByTestId('doc-graph-pdf-input').setInputFiles(run.fixture('biology-notes.pdf'));
  await page.locator('[data-doc-card="true"]', { hasText: 'biology-notes.pdf' }).waitFor({ timeout: 20000 });
  run.check('PDF fixture attaches and appears as a draggable card on Docs board', true);

  // 4. Link the attached PDF card to the Formula Hub doc
  const pdfCard = page.locator('[data-doc-card="true"]', { hasText: 'biology-notes.pdf' }).first();
  await pdfCard.click();
  await page.getByTestId('doc-context-drawer').waitFor({ timeout: 5000 });
  await page.getByRole('button', { name: 'Link to doc' }).click();
  await page.getByTestId('doc-card-doc:bdoc-formula').click();
  await page.getByPlaceholder(/Optional label/i).fill('exam overview');
  await page.getByRole('button', { name: 'Save link' }).click();
  await page.waitForTimeout(250);
  const boardText = (await page.getByTestId('freeform-doc-board').textContent()) ?? '';
  run.check('student can draw a labeled link between PDF and web doc', boardText.includes('exam overview'));

  // 5. Open PDF Viewer and verify page renders & linked docs ribbon appears
  await pdfCard.click();
  await page.getByTestId('doc-context-drawer').getByRole('button', { name: /Open PDF|Open Page|Continue Page/i }).click();
  await page.getByTestId('pdf-page-viewer-modal').waitFor({ timeout: 10000 });
  await page.waitForTimeout(2000);
  const modalText = (await page.getByTestId('pdf-page-viewer-modal').textContent()) ?? '';
  run.check('PDF viewer shows Linked docs ribbon with connected doc', modalText.includes('Final Exam Formula & Diagram Hub'));
  const canvasRendered = await page
    .getByTestId('pdf-viewer-canvas')
    .evaluate((c) => c.width > 0 && c.height > 0)
    .catch(() => false);
  run.check('PDF page canvas renders non-zero dimensions', canvasRendered);

  // 6. Search inside attached PDF
  await page.keyboard.press('Escape');
  await page.waitForTimeout(250);
  const pdfSearch = page.getByPlaceholder(/Search a word inside/i);
  await pdfSearch.fill('photosynthesis');
  await page.waitForTimeout(600);
  const svgHits = (await page.getByTestId('document-graph-svg').count()) === 1;
  run.check('keyword search inside PDF renders match graph', svgHits);

  await run.quit(handle);
  run.finish();
})().catch((err) => run.crashed(err));
