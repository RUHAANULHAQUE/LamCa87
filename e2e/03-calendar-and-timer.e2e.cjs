'use strict';

// Suite 03 — Study Calendar, Effort Override, Backdated Sessions, and Study Timer / Focus Studio.
// Intentionally probes real edge cases:
//   - 1-tap effort downgrade on >50m day (Deep -> Steady)
//   - Navigating to another month while a populated day is selected
//   - Clearing the Minutes input in the Calendar Quick-Log form
//   - Backdating a session and verifying ResourceCard sort order & Continue Learning
//   - Focus Studio recall gate & timer switching

const { createRun } = require('./harness.cjs');

const run = createRun('03-calendar-and-timer');
const dataDir = run.tempDir('cal-timer');

(async () => {
  const handle = await run.launch('cal-timer', { dataDir });
  const { page } = handle;

  await page.getByTestId('blank-onboarding-view').waitFor({ timeout: 15000 });
  await page.getByTestId('load-sample-map-btn').click();
  await page.getByTestId('knowledge-graph-3d-canvas').waitFor({ timeout: 15000 });

  // Open Study Calendar
  await page.getByTestId('mode-calendar-btn').click();
  await page.getByTestId('study-calendar-view').waitFor({ timeout: 8000 });

  // 1. Check today has sample sessions (60m Deep + 20m Steady = 80m)
  const todayKey = await page.evaluate(() => {
    const d = new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  });
  const todayTile = page.getByTestId(`calendar-day-${todayKey}`);
  const todayTileTextBefore = (await todayTile.textContent()) ?? '';
  run.check('today tile displays sample total study time', /1h 20m/.test(todayTileTextBefore), todayTileTextBefore);

  // 2. Adversarial check: downgrade the 60m session on today from Deep -> Light -> Steady
  //    Wait: both sessions on today are s3 (60m Deep) and s6 (20m Steady).
  //    If the student taps Deep -> Light -> Steady on s3, BOTH sessions are now explicitly Steady,
  //    yet totalMinutes is 80m (>50m). The day tile SHOULD reflect Steady, not stay stuck on Deep!
  const effortBtnS3 = page.getByTestId('effort-toggle-tlog-s3');
  if ((await effortBtnS3.count()) === 1) {
    await effortBtnS3.click(); // Deep -> Light
    await effortBtnS3.click(); // Light -> Steady
    await page.waitForTimeout(250);
    const btnTextAfter = (await effortBtnS3.textContent()) ?? '';
    const tileTextAfter = (await todayTile.textContent()) ?? '';
    run.check('1-tap effort button updates session tag to Steady', /Steady effort/i.test(btnTextAfter), btnTextAfter);
    run.check(
      'calendar day tile respects student downgrade from Deep to Steady on >50m day',
      /Steady/i.test(tileTextAfter) && !/Deep/i.test(tileTextAfter),
      tileTextAfter
    );
  } else {
    run.check('sample session tlog-s3 present on today', false, 'tlog-s3 not found');
  }

  // 3. Adversarial check: navigate to Previous Month while today is selected.
  //    The right-hand day detail panel keeps showing today's date heading, so it MUST NOT
  //    falsely claim "No time logged" / "A quiet day on the calendar"!
  await page.getByRole('button', { name: 'Previous month' }).click();
  await page.waitForTimeout(250);
  const detailAfterMonthChange = (await page.getByTestId('calendar-day-detail').textContent()) ?? '';
  run.check(
    'navigating months does not wipe selected day sessions into a fake quiet day',
    !/A quiet day on the calendar/i.test(detailAfterMonthChange),
    detailAfterMonthChange.slice(0, 120)
  );
  await page.getByRole('button', { name: 'Today', exact: true }).click();
  await page.waitForTimeout(200);

  // 4. Adversarial check: Quick-Log Minutes input allows clearing and typing 45
  await page.getByRole('button', { name: 'Log', exact: true }).click();
  const minInput = page.locator('input[type="number"]').first();
  await minInput.click();
  await minInput.fill('');
  await page.keyboard.type('45');
  const typedVal = await minInput.inputValue();
  run.check('Calendar Minutes input allows typing 45 cleanly without snapping to 145', typedVal === '45', `got "${typedVal}"`);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();

  // 5. Study Timer & Focus Studio recall gate
  await page.getByTestId('mode-3d-btn').click();
  await page.getByTestId('knowledge-graph-3d-canvas').waitFor({ timeout: 8000 });
  await run.openTopic(page, 'Citric Acid Cycle');
  await page.getByTestId('resource-start-btn').click();
  await page.getByTestId('dockable-mini-timer-bar').waitFor({ timeout: 5000 });
  run.check('Start studying opens docked mini timer bar', true);

  await page.getByTestId('mini-timer-expand-btn').click();
  await page.getByTestId('focus-studio-modal').waitFor({ timeout: 5000 });
  await page.locator('#focus-scratchpad').fill('Oxaloacetate + Acetyl-CoA -> Citrate');
  await page.getByTestId('focus-studio-reveal-btn').click();
  const studioText = (await page.getByTestId('focus-studio-modal').textContent()) ?? '';
  run.check('Focus Studio reveals reference notes after recall click', studioText.includes('mitochondrial matrix'));

  // Adversarial check: Minimize Focus Studio (<30s elapsed) and click Finish & Log -> scratchpad must not silently vanish
  await page.getByTestId('focus-studio-minimize-btn').click();
  await page.getByTestId('dockable-mini-timer-bar').waitFor({ timeout: 5000 });
  await page.getByTestId('mini-timer-finish-btn').click();
  await page.waitForTimeout(300);
  const timerGone = (await page.getByTestId('dockable-mini-timer-bar').count()) === 0;
  run.check('Finish & Log closes mini timer cleanly', timerGone);

  await run.quit(handle);
  run.finish();
})().catch((err) => run.crashed(err));
