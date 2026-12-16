'use strict';

// Suite 02 — Workspace Lifecycle, Persistence, Undo/Redo, Backup Menu, and Save Recovery.

const fs = require('node:fs');
const path = require('node:path');
const { createRun } = require('./harness.cjs');

const run = createRun('02-workspace-persistence');
const dataDir = run.tempDir('persist');
const workspaceFile = path.join(dataDir, 'data', 'workspace.json');

(async () => {
  let handle = await run.launch('session-1', { dataDir });
  let { page } = handle;

  // Create initial Skill + Resource via onboarding
  await page.getByTestId('blank-onboarding-view').waitFor({ timeout: 15000 });
  await page.getByTestId('onboard-skill-input').fill('Organic Chemistry');
  await page.getByTestId('onboard-resource-input').fill('Alkanes Chapter 1');
  await page.getByTestId('onboard-start-btn').click();
  await page.getByTestId('node-inspector').waitFor({ timeout: 8000 });

  const initialTitle = (await page.getByTestId('inspector-node-title').textContent())?.trim();
  run.check('onboarding creates and opens first Resource', initialTitle === 'Alkanes Chapter 1', initialTitle);

  // Batch paste a list of Resources under the Skill
  await run.openTopic(page, 'Organic Chemistry');
  await page.getByTestId('inspector-add-child-input').fill('Stereochemistry\n- Substitution Reactions\n3. Elimination');
  const addBtnLabel = (await page.getByTestId('inspector-add-child-btn').textContent())?.trim();
  run.check('batch paste counts parsed names on Add button', /Add 3/.test(addBtnLabel ?? ''), addBtnLabel);
  await page.getByTestId('inspector-add-child-btn').click();
  await page.waitForTimeout(300);
  const childListText = (await page.getByTestId('inspector-child-list').textContent()) ?? '';
  run.check(
    'batch paste adds all 3 resources',
    ['Stereochemistry', 'Substitution Reactions', 'Elimination'].every((n) => childListText.includes(n))
  );

  // Undo removes the whole batch in one step, Redo restores it
  await page.getByTestId('topbar-undo-btn').click();
  await page.waitForTimeout(250);
  const afterUndo = (await page.getByTestId('inspector-child-list').textContent()) ?? '';
  run.check('single Undo removes batch-added resources', !afterUndo.includes('Stereochemistry'));
  await page.getByTestId('topbar-redo-btn').click();
  await page.waitForTimeout(250);
  const afterRedo = (await page.getByTestId('inspector-child-list').textContent()) ?? '';
  run.check('Redo restores batch-added resources', afterRedo.includes('Stereochemistry'));

  // Type notes right before closing to verify flush on close
  await run.openTopic(page, 'Alkanes Chapter 1');
  const notes = page.getByTestId('resource-notes-textarea');
  await notes.fill('Chair conformations minimize steric strain.');

  if (!run.isBrowserMode) {
    // Desktop menu File > Back Up or Restore Maps…
    await run.clickMenu(handle.app, 'File', 'Back Up or Restore Maps…');
    await page.waitForTimeout(300);
    const backupOpen = (await page.getByRole('dialog', { name: 'Backup and import' }).count()) === 1;
    run.check('File > Back Up or Restore Maps… opens BackupModal', backupOpen);
    await page.keyboard.press('Escape');
    await page.waitForTimeout(200);

    await run.closeWindow(handle);
    const saved = JSON.parse(fs.readFileSync(workspaceFile, 'utf8'));
    const res = saved.resources.find((r) => r.name === 'Alkanes Chapter 1');
    run.check('notes typed right before window close persist to disk', res?.referenceNotes === 'Chair conformations minimize steric strain.');

    // Reopen and simulate disk write failure (directory blocking workspace.json)
    handle = await run.launch('session-2', { dataDir });
    page = handle.page;
    await page.getByTestId('knowledge-graph-3d-canvas').waitFor({ timeout: 15000 });
    run.check('map reloads from disk on restart', (await page.getByTestId('blank-onboarding-view').count()) === 0);

    const backupText = fs.readFileSync(workspaceFile, 'utf8');
    fs.rmSync(workspaceFile);
    fs.mkdirSync(workspaceFile);
    fs.writeFileSync(path.join(workspaceFile, 'blocker'), 'x');

    await page.getByTestId('topbar-add-skill-btn').click();
    await page.getByTestId('modal-skill-name-input').fill('Physics');
    await page.getByTestId('modal-add-skill-submit').click();
    await page.getByTestId('save-problem-banner').waitFor({ timeout: 6000 });
    run.check('disk write failure displays SaveProblemBanner', true);

    fs.rmSync(workspaceFile, { recursive: true });
    fs.writeFileSync(workspaceFile, backupText);
    await page.getByTestId('save-problem-banner').waitFor({ state: 'detached', timeout: 25000 });
    const recovered = JSON.parse(fs.readFileSync(workspaceFile, 'utf8'));
    run.check('save recovers automatically and writes queued Physics skill', recovered.skills.some((s) => s.name === 'Physics'));

    await run.quit(handle);
  } else {
    // Wait for debounce + browser reload persistence check
    await page.waitForTimeout(700);
    await page.reload({ waitUntil: 'load' });
    await page.getByTestId('knowledge-graph-3d-canvas').waitFor({ timeout: 15000 });
    await run.openTopic(page, 'Alkanes Chapter 1');
    const persistedNotes = await page.getByTestId('resource-notes-textarea').inputValue();
    run.check('notes persist across page reload', persistedNotes === 'Chair conformations minimize steric strain.', persistedNotes);
    run.skip('File > Back Up or Restore Maps… opens BackupModal');
    run.skip('disk write failure displays SaveProblemBanner');
    run.skip('save recovers automatically and writes queued Physics skill');
    await run.quit(handle);
  }

  run.finish({ expected: [/Lamca could not save your workspace file/] });
})().catch((err) => run.crashed(err));
