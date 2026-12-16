'use strict';

const { describe, it } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const files = require('./files.cjs');

const ROOT = path.resolve(__dirname, '..');

function makeTempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), `lamca-audit-${prefix}-`));
}

describe('Adversarial Audit — Electron File & IPC Layer Integration Tests', () => {
  it('[AUDIT-E01] updatePdfMeta refuses to create a zombie metadata entry when the PDF binary was deleted', async () => {
    const dir = makeTempDir('zombie-meta');
    try {
      const record = {
        id: 'pdf-deleted-1',
        tabId: 'tab-1',
        resourceId: 'res-1',
        resource: 'Cell Bio',
        fileName: 'ghost.pdf',
        pageCount: 5,
        sizeBytes: 128,
        uploadedAt: '2026-12-01T10:00:00.000Z',
        lastPageNumber: 2,
      };
      await files.savePdf(dir, record, Buffer.from('%PDF-1.4\nbody'));
      await files.trashPdf(dir, record.id);

      // Delayed metadata write arrives after trash
      await files.updatePdfMeta(dir, { ...record, lastPageNumber: 4 }).catch(() => {});

      const listed = await files.listPdfs(dir, 'tab-1');
      const zombie = listed.find((d) => d.id === record.id);
      assert.equal(
        zombie,
        undefined,
        'updatePdfMeta resurrected a zombie metadata record in pdfs/ whose .pdf binary is gone!'
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('[AUDIT-E02] trashPdf rolls back cleanly if moving metadata fails after moving the PDF binary', async () => {
    const dir = makeTempDir('partial-move');
    try {
      const record = {
        id: 'pdf-rollback-1',
        tabId: 'tab-1',
        resourceId: 'res-1',
        resource: 'Bio',
        fileName: 'notes.pdf',
        pageCount: 1,
        sizeBytes: 64,
        uploadedAt: '2026-12-01T10:00:00.000Z',
      };
      await files.savePdf(dir, record, Buffer.from('%PDF-1.4\nhello'));

      // Create a non-empty directory at trash/<id>.json so renaming meta into trash throws EISDIR/ENOTEMPTY
      const trashDir = path.join(dir, 'pdfs', 'trash');
      const blockerMetaDir = path.join(trashDir, `${record.id}.json`);
      fs.mkdirSync(blockerMetaDir, { recursive: true });
      fs.writeFileSync(path.join(blockerMetaDir, 'lock'), 'x');

      await assert.rejects(() => files.trashPdf(dir, record.id));

      // After failed trash, either the PDF is still readable in pdfs/ OR it is not listed in pdfs/
      const listed = await files.listPdfs(dir, 'tab-1');
      const binary = await files.readPdf(dir, record.id);
      if (listed.some((d) => d.id === record.id)) {
        assert.notEqual(
          binary,
          null,
          'Partial trashPdf failure left .meta.json in pdfs/ while .pdf binary was moved into trash/ with no rollback!'
        );
      }
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('[AUDIT-E03] quarantineWorkspace does not overwrite a prior quarantine file within the same millisecond', () => {
    const dir = makeTempDir('quarantine-collision');
    const origNow = Date.now;
    try {
      Date.now = () => 1_765_800_000_000;
      const wsPath = files.workspaceFile(dir);
      fs.mkdirSync(path.dirname(wsPath), { recursive: true });

      fs.writeFileSync(wsPath, 'CORRUPT-PAYLOAD-FIRST');
      files.quarantineWorkspace(dir);

      fs.writeFileSync(wsPath, 'CORRUPT-PAYLOAD-SECOND');
      files.quarantineWorkspace(dir);

      const wsDir = path.dirname(wsPath);
      const quarantined = fs
        .readdirSync(wsDir)
        .filter((f) => f.startsWith('workspace.unreadable-'));
      assert.equal(
        quarantined.length,
        2,
        `Second quarantineWorkspace in same millisecond overwrote the first (found ${quarantined.length} file)`
      );
    } finally {
      Date.now = origNow;
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('[AUDIT-E04] writeDailyBackup with keep <= 0 does not immediately delete the backup it just created', () => {
    const dir = makeTempDir('daily-backup-keep');
    try {
      const wsPath = files.workspaceFile(dir);
      fs.mkdirSync(path.dirname(wsPath), { recursive: true });
      fs.writeFileSync(wsPath, '{"ok":true}');
      files.writeDailyBackup(dir, new Date(), 0);
      const backupsDir = path.join(dir, 'backups');
      const remaining = fs.existsSync(backupsDir)
        ? fs.readdirSync(backupsDir).filter((f) => f.startsWith('workspace-'))
        : [];
      assert.ok(
        remaining.length >= 1,
        'writeDailyBackup(..., 0) deleted the freshly written backup immediately due to slice(0) === all items'
      );
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });

  it('[AUDIT-E05] Electron main.cjs allows microphone permission for STT and Google Sign-In popup for Community Hub', () => {
    const mainSrc = fs.readFileSync(path.join(ROOT, 'electron/main.cjs'), 'utf8');

    // Check setPermissionRequestHandler does not blindly reject media/microphone
    const permBlock = mainSrc.match(/setPermissionRequestHandler\([\s\S]*?\}\);/);
    assert.ok(permBlock, 'Expected setPermissionRequestHandler in electron/main.cjs');
    assert.equal(
      /callback\(false\)/.test(permBlock[0]) && !/media|microphone/.test(permBlock[0]),
      false,
      'electron/main.cjs unconditionally denies ALL permission requests including microphone (media), breaking Speech-to-Text on desktop'
    );

    // Check setWindowOpenHandler allows Firebase Google Auth popups instead of denying all window.open
    const popupBlock = mainSrc.match(/setWindowOpenHandler\([\s\S]*?\}\);/);
    assert.ok(popupBlock, 'Expected setWindowOpenHandler in electron/main.cjs');
    assert.equal(
      /action:\s*['"]allow['"]/.test(popupBlock[0]),
      true,
      'electron/main.cjs denies all popups, breaking Firebase signInWithPopup for Community Maps Hub publishing on desktop'
    );
  });
});
