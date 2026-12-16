'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const files = require('./files.cjs');

function tempDataDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'lamca-files-'));
}

test('quarantineWorkspace keeps the unreadable file under a new name', () => {
  const dir = tempDataDir();
  assert.equal(files.quarantineWorkspace(dir), null);
  fs.writeFileSync(path.join(dir, 'workspace.json'), '{"schemaVersion":2}');
  const kept = files.quarantineWorkspace(dir);
  assert.ok(kept && fs.existsSync(kept));
  assert.equal(fs.readFileSync(kept, 'utf8'), '{"schemaVersion":2}');
  assert.equal(fs.existsSync(path.join(dir, 'workspace.json')), false);
});

test('loadWorkspaceText renames a file that is not JSON instead of returning it', () => {
  const dir = tempDataDir();
  fs.writeFileSync(path.join(dir, 'workspace.json'), 'not json');
  assert.equal(files.loadWorkspaceText(dir), null);
  assert.ok(fs.readdirSync(dir).some((n) => n.startsWith('workspace.damaged-')));
});

test('settings.json is read back as written, and only valid JSON is written', () => {
  const dir = tempDataDir();
  assert.equal(files.loadSettingsText(dir), null);
  files.saveSettingsText(dir, '{"tourSeen":2,"timer":null}');
  assert.equal(files.loadSettingsText(dir), '{"tourSeen":2,"timer":null}');
  assert.throws(() => files.saveSettingsText(dir, 'not json'));
  assert.equal(files.loadSettingsText(dir), '{"tourSeen":2,"timer":null}');
});

test('writeDailyBackup keeps one copy per day and only the newest seven', () => {
  const dir = tempDataDir();
  fs.writeFileSync(path.join(dir, 'workspace.json'), '{"day":1}');
  for (let day = 1; day <= 10; day += 1) {
    files.writeDailyBackup(dir, new Date(2026, 11, day, 9));
  }
  // A second launch on the same day does not replace that day's copy.
  fs.writeFileSync(path.join(dir, 'workspace.json'), '{"day":"later"}');
  files.writeDailyBackup(dir, new Date(2026, 11, 10, 18));

  const backups = fs.readdirSync(path.join(dir, 'backups')).sort();
  assert.equal(backups.length, files.BACKUP_DAYS_KEPT);
  assert.equal(backups[0], 'workspace-2026-12-04.json');
  assert.equal(backups[6], 'workspace-2026-12-10.json');
  assert.equal(fs.readFileSync(path.join(dir, 'backups', backups[6]), 'utf8'), '{"day":1}');
});

test('writeDailyBackup skips a workspace that is not valid JSON', () => {
  const dir = tempDataDir();
  fs.writeFileSync(path.join(dir, 'workspace.json'), '{broken');
  assert.equal(files.writeDailyBackup(dir), null);
});

const record = (id, tabId, extra = {}) => ({
  id,
  tabId,
  resourceId: `res-${id}`,
  resource: 'Book',
  fileName: `${id}.pdf`,
  sizeBytes: 3,
  pageCount: 1,
  searchablePageCount: 1,
  uploadedAt: '2026-12-14T00:00:00.000Z',
  ...extra,
});

test('PDF details are listed without their page text, which loads on its own', async () => {
  const dir = tempDataDir();
  const pages = [{ pageNumber: 1, text: 'hello world' }];
  await files.savePdf(dir, { ...record('a', 't1'), pages }, Buffer.from('pdf'));
  await files.savePdf(dir, { ...record('b', 't2'), pages }, Buffer.from('pdf'));

  const t1 = await files.listPdfs(dir, 't1');
  assert.deepEqual(t1.map((r) => r.id), ['a']);
  assert.equal(t1[0].pages, undefined);
  assert.equal((await files.listPdfs(dir, null)).length, 2);
  assert.deepEqual(await files.readPdfText(dir, 'a'), pages);
  assert.equal((await files.readPdf(dir, 'a')).toString(), 'pdf');
});

test('older PDF records with text inside are split on first read', async () => {
  const dir = tempDataDir();
  const pdfs = path.join(dir, 'pdfs');
  fs.mkdirSync(pdfs, { recursive: true });
  const pages = [{ pageNumber: 1, text: 'legacy' }];
  fs.writeFileSync(path.join(pdfs, 'old.json'), JSON.stringify({ ...record('old', 't1'), pages }));
  fs.writeFileSync(path.join(pdfs, 'old.pdf'), 'pdf');

  const listed = await files.listPdfs(dir, 't1');
  assert.equal(listed[0].pages, undefined);
  const meta = JSON.parse(fs.readFileSync(path.join(pdfs, 'old.json'), 'utf8'));
  assert.equal(meta.pages, undefined);
  assert.deepEqual(await files.readPdfText(dir, 'old'), pages);
});

test('trash and restore move a PDF out and back, and the trash empties', async () => {
  const dir = tempDataDir();
  await files.savePdf(dir, { ...record('a', 't1'), pages: [] }, Buffer.from('pdf'));
  await files.trashPdf(dir, 'a');
  assert.equal((await files.listPdfs(dir, null)).length, 0);
  await files.restorePdf(dir, 'a');
  assert.equal((await files.listPdfs(dir, null)).length, 1);

  await files.trashPdf(dir, 'a');
  files.emptyTrash(dir);
  await files.restorePdf(dir, 'a'); // nothing left to restore, and no error
  assert.equal((await files.listPdfs(dir, null)).length, 0);
});

test('orphaned PDFs are set aside, not deleted', async () => {
  const dir = tempDataDir();
  await files.savePdf(dir, { ...record('a', 't1'), pages: [] }, Buffer.from('pdf'));
  await files.setAsidePdfs(dir, ['a']);
  assert.equal((await files.listPdfs(dir, null)).length, 0);
  assert.ok(fs.existsSync(path.join(dir, 'pdfs', 'orphaned', 'a.pdf')));
});

test('PDF ids that could reach outside the folder are refused', async () => {
  const dir = tempDataDir();
  await assert.rejects(() => files.readPdf(dir, '../workspace'));
  await assert.rejects(() => files.trashPdf(dir, 'a/b'));
});
