#!/usr/bin/env bash
# Live browser smoke & adversarial UI audit against http://localhost:3000 using playwright-cli.
# Strictly read-only against Firebase Firestore (no cloud writes/deletes).
set -euo pipefail

APP_URL="${LAMCA_AUDIT_URL:-http://localhost:3000}"
SESSION="lamca-audit-$$"

cleanup() {
  playwright-cli -s="$SESSION" close >/dev/null 2>&1 || true
}
trap cleanup EXIT

echo "=== Lamca Live Browser Smoke & Adversarial Audit ($APP_URL) ==="

playwright-cli -s="$SESSION" open "$APP_URL"
playwright-cli -s="$SESSION" resize 1440 900

# Clear any prior localStorage so we audit a deterministic clean cold boot
playwright-cli -s="$SESSION" eval "() => { localStorage.clear(); location.reload(); }" >/dev/null
sleep 2

echo "--- [1] Cold boot console & network check ---"
playwright-cli -s="$SESSION" console > /tmp/lamca-audit-console-boot.txt 2>&1 || true
cat /tmp/lamca-audit-console-boot.txt

echo "--- [2] Cold boot DOM & sample map load ---"
playwright-cli -s="$SESSION" eval "() => {
  const onboarding = !!document.querySelector('[data-testid=\"blank-onboarding-view\"]');
  const bodyFont = getComputedStyle(document.body).fontFamily;
  return { onboarding, bodyFont };
}"

playwright-cli -s="$SESSION" eval "() => {
  document.querySelector('[data-testid=\"load-sample-map-btn\"]')?.click();
  return 'clicked-sample';
}" >/dev/null
sleep 1.5

echo "--- [3] 3D Map, TopBar, Unified Search & Legacy E2E Selector Check ---"
playwright-cli -s="$SESSION" eval "() => {
  const has3d = !!document.querySelector('[data-testid=\"knowledge-graph-3d-canvas\"]');
  const legacyFindBtn = Array.from(document.querySelectorAll('button')).some(b => /find topic/i.test(b.textContent || ''));
  const searchBtn = document.querySelector('[data-testid=\"map-dock-search-btn\"]');
  const topbarText = document.querySelector('header')?.textContent || '';
  const hasResumeThisWeek = /resume.*this week|this week.*resume/i.test(topbarText);
  return {
    has3d,
    legacyFindTopicButtonPresent: legacyFindBtn,
    newSearchButtonText: searchBtn?.textContent?.trim() || null,
    topbarHasRedundantThisWeek: hasResumeThisWeek,
    recallDueBadgeText: document.querySelector('[data-testid=\"topbar-start-recall-btn\"]')?.textContent?.trim() || null
  };
}"

echo "--- [4] Open Search, locate Citric Acid Cycle, test Timer + Hide Clock + Sketchpad + Voice ---"
playwright-cli -s="$SESSION" eval "() => {
  document.querySelector('[data-testid=\"map-dock-search-btn\"]')?.click();
}" >/dev/null
sleep 0.4
playwright-cli -s="$SESSION" eval "() => {
  const input = document.querySelector('[data-testid=\"map-search-input\"]');
  if (!input) return { error: 'no search input' };
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(input, 'mitochondrial');
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return { ok: true };
}" >/dev/null
sleep 0.4
playwright-cli -s="$SESSION" eval "() => {
  const results = Array.from(document.querySelectorAll('[data-testid^=\"search-result-\"]')).map(el => ({
    testid: el.getAttribute('data-testid'),
    text: el.textContent?.trim().slice(0, 80)
  }));
  const noteHit = document.querySelector('[data-testid=\"search-result-note\"]');
  noteHit?.click();
  return { resultCount: results.length, results };
}"
sleep 0.5

echo "--- [5] ResourceCard: Timer Hide Clock, Sketchpad, Voice Toolbar, LearnFirst stale picker check ---"
playwright-cli -s="$SESSION" eval "() => {
  const title = document.querySelector('[data-testid=\"inspector-node-title\"]')?.textContent?.trim();
  const hasVoice = !!document.querySelector('[data-testid=\"notes-voice-toolbar\"]');
  const hasSketch = !!document.querySelector('[data-testid=\"notebook-sketchpad\"]');
  document.querySelector('[data-testid=\"resource-start-btn\"]')?.click();
  return { title, hasVoice, hasSketch };
}"
sleep 0.5
playwright-cli -s="$SESSION" eval "() => {
  const clockBefore = document.querySelector('[data-testid=\"mini-timer-clock\"]')?.textContent?.trim();
  document.querySelector('[data-testid=\"mini-timer-hide-clock-btn\"]')?.click();
  return { clockBefore };
}"
sleep 0.3
playwright-cli -s="$SESSION" eval "() => {
  const clockHidden = document.querySelector('[data-testid=\"mini-timer-clock\"]')?.textContent?.trim();
  const controlsStillVisible = !!document.querySelector('[data-testid=\"mini-timer-pause-btn\"]') && !!document.querySelector('[data-testid=\"mini-timer-finish-btn\"]');
  // Switch to parent Subject (Cellular Energy), open LearnFirst picker, then switch to parent Skill (Cell Biology)
  document.querySelector('[data-testid=\"node-inspector\"] button.ink-link')?.click();
  return { clockHidden, controlsStillVisible };
}"
sleep 0.3
playwright-cli -s="$SESSION" eval "() => {
  const subjectTitle = document.querySelector('[data-testid=\"inspector-node-title\"]')?.textContent?.trim();
  document.querySelector('[data-testid=\"learn-first-add-btn\"]')?.click();
  return { subjectTitle };
}"
sleep 0.3
playwright-cli -s="$SESSION" eval "() => {
  const pickerOpenOnSubject = !!document.querySelector('[data-testid=\"learn-first-picker\"]');
  const parentBtn = document.querySelector('[data-testid=\"node-inspector\"] button.ink-link');
  parentBtn?.click();
  return { pickerOpenOnSubject, clickedParent: parentBtn?.textContent?.trim() || null };
}"
sleep 0.4
playwright-cli -s="$SESSION" eval "() => {
  const newTitle = document.querySelector('[data-testid=\"inspector-node-title\"]')?.textContent?.trim();
  const pickerStayedOpenOnNewNode = !!document.querySelector('[data-testid=\"learn-first-picker\"]');
  // Stop/discard timer
  document.querySelector('[aria-label=\"Discard study timer\"]')?.click();
  return { newTitle, pickerStayedOpenOnNewNode };
}"

echo "--- [6] Docs Board: Add Web Doc category bug & Reassign/PDF Book Reader check ---"
playwright-cli -s="$SESSION" eval "() => {
  document.querySelector('[data-testid=\"mode-documents-btn\"]')?.click();
}" >/dev/null
sleep 0.5
playwright-cli -s="$SESSION" eval "() => {
  document.querySelector('[data-testid=\"add-board-doc-btn\"]')?.click();
}" >/dev/null
sleep 0.3
playwright-cli -s="$SESSION" eval "() => {
  const form = document.querySelector('[data-testid=\"add-board-doc-form\"]');
  const inputs = form.querySelectorAll('input');
  const select = form.querySelector('select');
  const setInput = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  const setSelect = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setInput.call(inputs[0], 'Audit Lecture Slides');
  inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
  setInput.call(inputs[1], 'https://example.org/bio-deck');
  inputs[1].dispatchEvent(new Event('input', { bubbles: true }));
  setSelect.call(select, 'slides');
  select.dispatchEvent(new Event('change', { bubbles: true }));
  return { selectedKindInForm: select.value };
}"
sleep 0.2
playwright-cli -s="$SESSION" eval "() => {
  const form = document.querySelector('[data-testid=\"add-board-doc-form\"]');
  form.querySelector('button[type=\"submit\"]')?.click();
}" >/dev/null
sleep 0.4
playwright-cli -s="$SESSION" eval "() => {
  const raw = JSON.parse(localStorage.getItem('lamca.workspace.v5') || '{}');
  const added = (raw.boardDocs || []).find(d => d.title === 'Audit Lecture Slides');
  return { addedTitle: added?.title || null, expectedKind: 'slides', actualPersistedKind: added?.kind || null };
}"

echo "--- [7] 24h Recall Queue: Open & Skip-All Misleading Message Check ---"
playwright-cli -s="$SESSION" eval "() => {
  document.querySelector('[data-testid=\"topbar-start-recall-btn\"]')?.click();
}" >/dev/null
sleep 0.5
playwright-cli -s="$SESSION" eval "() => {
  const modal = document.querySelector('[data-testid=\"recall-queue-modal\"]');
  if (!modal) return { opened: false };
  let skipped = 0;
  for (let i = 0; i < 10; i++) {
    const skipBtn = Array.from(modal.querySelectorAll('button')).find(b => /skip/i.test(b.textContent || ''));
    if (!skipBtn) break;
    skipBtn.click();
    skipped++;
  }
  return { opened: true, skippedClicks: skipped };
}"
sleep 0.3
playwright-cli -s="$SESSION" eval "() => {
  const modal = document.querySelector('[data-testid=\"recall-queue-modal\"]');
  const text = modal?.textContent?.trim().slice(0, 300) || null;
  document.querySelector('[data-testid=\"recall-queue-modal\"] [aria-label=\"Close recall session\"]')?.click();
  return { doneScreenText: text };
}"

echo "--- [8] Community Maps Hub: Live Read-Only Firestore Query Check ---"
playwright-cli -s="$SESSION" eval "() => {
  document.querySelector('[data-testid=\"topbar-share-btn\"]')?.click();
}" >/dev/null
sleep 2.5
playwright-cli -s="$SESSION" eval "() => {
  const modal = document.querySelector('[data-testid=\"map-pack-modal\"]');
  const cards = modal ? modal.querySelectorAll('[data-testid=\"community-map-card\"]').length : -1;
  const alertEl = modal?.querySelector('[role=\"alert\"]');
  const hasExportBtnOnDefaultTab = !!modal?.querySelector('[data-testid=\"map-pack-export-btn\"]');
  const bodySnippet = modal?.textContent?.replace(/\s+/g, ' ').trim().slice(0, 260) || '';
  return {
    hubModalOpened: !!modal,
    communityMapCards: cards,
    hubAlertError: alertEl?.textContent?.trim() || null,
    hasExportBtnOnDefaultTab,
    bodySnippet
  };
}"

echo "--- [9] Full Session Console & Network Audit ---"
playwright-cli -s="$SESSION" console > /tmp/lamca-audit-console-end.txt 2>&1 || true
cat /tmp/lamca-audit-console-end.txt
playwright-cli -s="$SESSION" network > /tmp/lamca-audit-network-end.txt 2>&1 || true
grep -iE 'firestore|googleapis|error|403|404|500|failed' /tmp/lamca-audit-network-end.txt || echo "(No matching error/Firestore lines in network log)"

echo "=== Live Browser Smoke Audit Complete ==="
