import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  GraphSubMode,
  PageKeywordMatch,
  ResourcePdfIndexRecord,
  ThemeMode,
  TimeLogDocContext,
} from './types/lamca';
import { analyzeLearningPath, buildTopicIndex, selectContinueLearning } from './lib/learnFirst';
import {
  buildRecallMergedNotes,
  getDueRecallTopics,
  getEarlyPracticeRecallTopics,
} from './lib/recallEngine';
import { desktopApi, isElectronDesktop } from './lib/desktop';
import { getSettings, updateSettings } from './lib/settings';
import { IS_MAC } from './lib/platform';
import { useWorkspaceStore } from './hooks/useWorkspaceStore';
import { useDocumentLibrary, type PdfAttachTarget } from './hooks/useDocumentLibrary';
import { DesktopRequiredScreen } from './components/DesktopRequiredScreen';
import { TopBar } from './components/TopBar';
import { KnowledgeGraphView } from './components/KnowledgeGraphView';
import { AddSkillModal } from './components/AddSkillModal';
import {
  PdfPageViewerModal,
  type PdfReassignOption,
} from './components/PdfPageViewerModal';
import { BackupModal } from './components/BackupModal';
import { UndoToast } from './components/UndoToast';
import { TutorialModal } from './components/TutorialModal';
import { StartupNotice } from './components/StartupNotice';
import { SaveProblemBanner } from './components/SaveProblemBanner';
import { MapPackModal, type MapPackModalState } from './components/MapPackModal';
import { RecallQueueModal } from './components/RecallQueueModal';
import type { ResourceMoveOption } from './components/ResourceCard';
import type { SideEffects } from './lib/history';
import type { ParsedMapPack } from './lib/mapPack';

interface OpenPdfState {
  doc: ResourcePdfIndexRecord;
  pageNumber: number;
  keyword?: string;
  matchedPages?: PageKeywordMatch[];
  resourceId?: string;
}

const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'url', 'email', 'number', 'password', 'tel']);

function isEditingText(): boolean {
  const el = document.activeElement as HTMLElement | null;
  if (!el) return false;
  if (el.isContentEditable || el.tagName === 'TEXTAREA') return true;
  if (el.tagName === 'INPUT') {
    return TEXT_INPUT_TYPES.has(((el as HTMLInputElement).type || '').toLowerCase());
  }
  return false;
}

function DesktopApp() {
  const store = useWorkspaceStore();
  const docLib = useDocumentLibrary(store.activeTab.id);
  const desktop = desktopApi();

  // Warm Paper Notebook (default) / Dark Sketchbook theme toggle
  const [theme, setTheme] = useState<ThemeMode>(() => getSettings().theme ?? 'paper');
  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'sketchbook');
  }, [theme]);

  const handleToggleTheme = useCallback(() => {
    setTheme((prev) => {
      const next: ThemeMode = prev === 'paper' ? 'sketchbook' : 'paper';
      updateSettings({ theme: next }, { now: true });
      return next;
    });
  }, []);

  // 24-Hour Active Recall toggle (persisted setting)
  const [recallEnabled, setRecallEnabled] = useState<boolean>(
    () => getSettings().recallEnabled ?? true
  );
  const handleToggleRecallEnabled = useCallback(() => {
    setRecallEnabled((prev) => {
      const next = !prev;
      updateSettings({ recallEnabled: next }, { now: true });
      return next;
    });
  }, []);
  const [recallOpen, setRecallOpen] = useState(false);

  const [subMode, setSubMode] = useState<GraphSubMode>('3d');
  const [addSkillOpen, setAddSkillOpen] = useState(false);
  const [backupOpen, setBackupOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const openTutorial = useCallback(() => setTourOpen(true), []);
  const [openPdf, setOpenPdf] = useState<OpenPdfState | null>(null);
  const [mapPack, setMapPack] = useState<MapPackModalState>(null);
  const [infoToast, setInfoToast] = useState<string | null>(null);
  const [focusNodeRequest, setFocusNodeRequest] = useState<{
    nodeId: string;
    nonce: number;
  } | null>(null);

  useEffect(() => {
    if (!infoToast) return;
    const id = window.setTimeout(() => setInfoToast(null), 5000);
    return () => window.clearTimeout(id);
  }, [infoToast]);

  const requestNodeFocus = useCallback((nodeId: string) => {
    setSubMode('3d');
    setFocusNodeRequest({ nodeId, nonce: Date.now() });
  }, []);

  const topicIndex = useMemo(
    () =>
      buildTopicIndex(
        store.workspace.skills,
        store.workspace.subjects,
        store.workspace.resources,
        store.activeTab.id
      ),
    [store.workspace.skills, store.workspace.subjects, store.workspace.resources, store.activeTab.id]
  );

  const pathAnalysis = useMemo(
    () => analyzeLearningPath(topicIndex, store.activeLearnFirstLinks),
    [topicIndex, store.activeLearnFirstLinks]
  );
  const learningPath = pathAnalysis.steps;
  const continueRec = useMemo(
    () => selectContinueLearning(topicIndex, store.activeLearnFirstLinks, pathAnalysis),
    [topicIndex, store.activeLearnFirstLinks, pathAnalysis]
  );

  // Periodic minute ticker so 24h recall badge updates live if a topic crosses 24h while open
  const [recallNowMs, setRecallNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setRecallNowMs(Date.now()), 60_000);
    return () => window.clearInterval(id);
  }, []);

  const dueRecallTopics = useMemo(
    () =>
      recallEnabled
        ? getDueRecallTopics(store.workspace, store.activeTab.id, docLib.documents, recallNowMs)
        : [],
    [recallEnabled, store.workspace, store.activeTab.id, docLib.documents, recallNowMs]
  );

  const earlyPracticeRecallTopics = useMemo(
    () =>
      getEarlyPracticeRecallTopics(
        store.workspace,
        store.activeTab.id,
        docLib.documents,
        recallNowMs
      ),
    [store.workspace, store.activeTab.id, docLib.documents, recallNowMs]
  );

  // All resources across all maps for PDF reassignment pickers
  const allResourceMoveOptions = useMemo<ResourceMoveOption[]>(() => {
    const tabById = new Map(store.workspace.tabs.map((t) => [t.id, t.name]));
    const skillById = new Map(store.workspace.skills.map((s) => [s.id, s.name]));
    const subjectById = new Map(store.workspace.subjects.map((s) => [s.id, s.name]));
    const multipleTabs = store.workspace.tabs.length > 1;
    return store.workspace.resources
      .map((res) => {
        const parts = [
          multipleTabs ? tabById.get(res.tabId) : null,
          skillById.get(res.skillId),
          res.subjectId ? subjectById.get(res.subjectId) : null,
          res.name,
        ].filter(Boolean);
        return {
          id: res.id,
          name: res.name,
          tabId: res.tabId,
          pathLabel: parts.join(' › '),
        };
      })
      .sort((a, b) => a.pathLabel.localeCompare(b.pathLabel));
  }, [
    store.workspace.tabs,
    store.workspace.skills,
    store.workspace.subjects,
    store.workspace.resources,
  ]);

  const pdfViewerReassignOptions = useMemo<PdfReassignOption[]>(
    () =>
      allResourceMoveOptions.map((opt) => ({
        resourceId: opt.id,
        resourceName: opt.name,
        tabId: opt.tabId,
        breadcrumb: opt.pathLabel,
      })),
    [allResourceMoveOptions]
  );

  /** Picks the active/recent doc context for a Resource so Calendar sessions can resume there. */
  const resolveDocContextForResource = useCallback(
    (resourceId: string): TimeLogDocContext | undefined => {
      const res = store.workspace.resources.find((r) => r.id === resourceId);
      if (!res) return undefined;

      if (openPdf && (openPdf.resourceId === resourceId || openPdf.doc.resourceId === resourceId)) {
        return {
          docId: openPdf.doc.id,
          docTitle: openPdf.doc.fileName,
          pageNumber: openPdf.doc.lastPageNumber ?? openPdf.pageNumber ?? 1,
        };
      }
      if (res.lastDocId) {
        const lastDoc = docLib.documents.find((d) => d.id === res.lastDocId);
        if (lastDoc) {
          return {
            docId: lastDoc.id,
            docTitle: lastDoc.fileName,
            pageNumber: lastDoc.lastPageNumber ?? 1,
          };
        }
      }
      const attachedPdf = docLib.documents.find((d) => d.resourceId === resourceId);
      if (attachedPdf) {
        return {
          docId: attachedPdf.id,
          docTitle: attachedPdf.fileName,
          pageNumber: attachedPdf.lastPageNumber ?? 1,
        };
      }
      if (res.links.length > 0) {
        return {
          docTitle: res.links[0].title,
          externalUrl: res.links[0].url,
        };
      }
      return undefined;
    },
    [store.workspace.resources, openPdf, docLib.documents]
  );

  const { setAsideOrphans } = docLib;
  const orphansCheckedRef = useRef(false);
  useEffect(() => {
    if (orphansCheckedRef.current) return;
    orphansCheckedRef.current = true;
    const report = store.startupReport.kind;
    if (report !== 'ok' && report !== 'repaired') return;
    const ids = new Set(store.workspace.resources.map((r) => r.id));
    setAsideOrphans(ids).catch((err) => console.error('Lamca could not tidy up PDFs.', err));
  }, [setAsideOrphans, store.startupReport.kind, store.workspace.resources]);

  const handleOpenPdfPage = useCallback(
    (
      doc: ResourcePdfIndexRecord,
      pageNumber: number,
      keyword?: string,
      matchedPages?: PageKeywordMatch[],
      resourceId?: string
    ) => {
      const resolvedResId = resourceId ?? doc.resourceId;
      if (resolvedResId) {
        store.setResourceLastDoc(resolvedResId, doc.id);
      }
      setOpenPdf({ doc, pageNumber, keyword, matchedPages, resourceId: resolvedResId });
    },
    [store]
  );

  // --- PDFs: attaching, reassigning, and removing with undo ---
  const {
    attachPdf,
    reassignDocument,
    trashDocument,
    untrashDocument,
    trashDocumentsOfResources,
    moveDocumentsOfResourcesToTab,
    importBundledPdfs,
    updateDocumentProgress,
  } = docLib;
  const { recordExternalChange } = store;

  const handlePdfPageChange = useCallback(
    (docId: string, pageNumber: number) => {
      void updateDocumentProgress(docId, pageNumber);
    },
    [updateDocumentProgress]
  );

  const handleAttachPdf = useCallback(
    async (target: PdfAttachTarget, file: File) => {
      const index = await attachPdf(target, file);
      if (!index) return null;
      recordExternalChange(
        `Attached "${index.fileName}" to "${target.resourceName}"`,
        async () => {
          await trashDocument(index.id);
        },
        () => untrashDocument(index)
      );
      return index;
    },
    [attachPdf, trashDocument, untrashDocument, recordExternalChange]
  );

  const handleReassignPdf = useCallback(
    async (
      docId: string,
      target: { resourceId: string; resourceName: string; tabId: string }
    ) => {
      const moved = await reassignDocument(docId, target);
      if (!moved) return null;
      const { previous, updated } = moved;

      if (previous.resourceId && previous.resourceId !== updated.resourceId) {
        store.setResourceLastDoc(previous.resourceId, null);
      }
      if (updated.resourceId) {
        store.setResourceLastDoc(updated.resourceId, updated.id);
      }
      setOpenPdf((current) =>
        current && current.doc.id === docId
          ? { ...current, doc: updated, resourceId: updated.resourceId }
          : current
      );

      recordExternalChange(
        `Moved "${updated.fileName}" to "${updated.resource}"`,
        async () => {
          await reassignDocument(docId, {
            resourceId: previous.resourceId ?? '',
            resourceName: previous.resource,
            tabId: previous.tabId,
          });
          setOpenPdf((current) =>
            current && current.doc.id === docId
              ? { ...current, doc: previous, resourceId: previous.resourceId }
              : current
          );
        },
        async () => {
          await reassignDocument(docId, target);
          setOpenPdf((current) =>
            current && current.doc.id === docId
              ? { ...current, doc: updated, resourceId: updated.resourceId }
              : current
          );
        }
      );

      setInfoToast(`Moved "${updated.fileName}" to "${updated.resource}".`);
      return updated;
    },
    [reassignDocument, store, recordExternalChange]
  );

  const handleDeletePdf = useCallback(
    async (docId: string) => {
      const removed = await trashDocument(docId);
      if (!removed) return null;
      setOpenPdf((current) => (current?.doc.id === docId ? null : current));
      store.cleanupPdfReferences(docId, `Removed "${removed.fileName}"`, {
        undo: () => untrashDocument(removed),
        redo: async () => {
          await trashDocument(removed.id);
        },
      });
      return removed;
    },
    [trashDocument, untrashDocument, store]
  );

  const handleImportSharedMap = useCallback(
    async (pack: ParsedMapPack) => {
      const made = store.prepareMapPack(pack);
      let importedRecords: ResourcePdfIndexRecord[] = [];
      if (made.pdfsToRestore.length > 0) {
        importedRecords = await importBundledPdfs(made.pdfsToRestore);
      }
      const importedIds = importedRecords.map((p) => p.id);
      const effects: SideEffects | undefined =
        importedIds.length > 0
          ? (() => {
              let trashed: ResourcePdfIndexRecord[] = [...importedRecords];
              return {
                undo: async () => {
                  const nextTrashed: ResourcePdfIndexRecord[] = [];
                  for (const rec of importedRecords) {
                    const t = await trashDocument(rec.id);
                    nextTrashed.push(t ?? rec);
                  }
                  trashed = nextTrashed;
                },
                redo: async () => {
                  for (const doc of trashed) {
                    await untrashDocument(doc);
                  }
                },
              };
            })()
          : undefined;
      store.commitMaterializedMapPack(made, effects);
      setSubMode('3d');
      return { mapName: made.tab.name, droppedLinks: made.droppedLinks };
    },
    [store, importBundledPdfs, trashDocument, untrashDocument]
  );

  // --- Deleting a map, Skill, Subject or Resource also removes its PDFs ---
  const { resourceIdsUnder } = store;
  const pdfEffectsFor = useCallback(
    (resourceIds: string[]): SideEffects => {
      let trashed: Awaited<ReturnType<typeof trashDocumentsOfResources>> = [];
      let pendingRedo: Promise<void> = Promise.resolve();
      return {
        undo: async () => {
          await pendingRedo;
          const toRestore = trashed;
          trashed = [];
          for (const doc of toRestore) await untrashDocument(doc);
        },
        redo: async () => {
          const job = trashDocumentsOfResources(resourceIds).then((list) => {
            trashed = list;
          });
          pendingRedo = job.catch(() => undefined);
          await job;
        },
      };
    },
    [trashDocumentsOfResources, untrashDocument]
  );

  const deleteWithPdfs = useCallback(
    (kind: 'tab' | 'skill' | 'subject' | 'resource', id: string) => {
      const effects = pdfEffectsFor(resourceIdsUnder(kind, id));
      const deleted =
        kind === 'tab'
          ? store.deleteTab(id, effects)
          : kind === 'skill'
            ? store.deleteSkill(id, effects)
            : kind === 'subject'
              ? store.deleteSubject(id, effects)
              : store.deleteResource(id, effects);
      if (!deleted) return;
      Promise.resolve(effects.redo()).catch((err: unknown) =>
        console.error('Lamca could not remove the PDFs.', err)
      );
    },
    [pdfEffectsFor, resourceIdsUnder, store]
  );

  const moveSubjectWithPdfs = useCallback(
    (subjectId: string, newSkillId: string) => {
      const subject = store.workspace.subjects.find((s) => s.id === subjectId);
      const targetSkill = store.workspace.skills.find((s) => s.id === newSkillId);
      if (!subject || !targetSkill || subject.skillId === newSkillId) return;
      if (subject.tabId === targetSkill.tabId) {
        store.moveSubject(subjectId, newSkillId);
        return;
      }
      const resIds = resourceIdsUnder('subject', subjectId);
      let movedDocs: Awaited<ReturnType<typeof moveDocumentsOfResourcesToTab>> = [];
      const effects: SideEffects = {
        undo: async () => {
          for (const item of movedDocs) {
            await reassignDocument(item.docId, {
              resourceId: item.resourceId,
              resourceName: item.resourceName,
              tabId: item.previousTabId,
            });
          }
        },
        redo: async () => {
          movedDocs = await moveDocumentsOfResourcesToTab(resIds, targetSkill.tabId);
        },
      };
      if (store.moveSubject(subjectId, newSkillId, effects)) {
        Promise.resolve(effects.redo()).catch((err: unknown) =>
          console.error('Lamca could not move attached PDFs to the destination map.', err)
        );
      }
    },
    [store, resourceIdsUnder, moveDocumentsOfResourcesToTab, reassignDocument]
  );

  const moveResourceWithPdfs = useCallback(
    (resourceId: string, parentNodeId: string) => {
      const resource = store.workspace.resources.find((r) => r.id === resourceId);
      if (!resource) return;
      const targetTabId = parentNodeId.startsWith('subject:')
        ? store.workspace.subjects.find((s) => s.id === parentNodeId.slice('subject:'.length))?.tabId
        : parentNodeId.startsWith('skill:')
          ? store.workspace.skills.find((s) => s.id === parentNodeId.slice('skill:'.length))?.tabId
          : undefined;
      if (!targetTabId || targetTabId === resource.tabId) {
        store.moveResource(resourceId, parentNodeId);
        return;
      }
      let movedDocs: Awaited<ReturnType<typeof moveDocumentsOfResourcesToTab>> = [];
      const effects: SideEffects = {
        undo: async () => {
          for (const item of movedDocs) {
            await reassignDocument(item.docId, {
              resourceId: item.resourceId,
              resourceName: item.resourceName,
              tabId: item.previousTabId,
            });
          }
        },
        redo: async () => {
          movedDocs = await moveDocumentsOfResourcesToTab([resourceId], targetTabId);
        },
      };
      if (store.moveResource(resourceId, parentNodeId, effects)) {
        Promise.resolve(effects.redo()).catch((err: unknown) =>
          console.error('Lamca could not move attached PDFs to the destination map.', err)
        );
      }
    },
    [store, moveDocumentsOfResourcesToTab, reassignDocument]
  );

  const handleLoadSampleMap = useCallback(() => {
    const allResIds = store.workspace.resources.map((r) => r.id);
    const effects = allResIds.length > 0 ? pdfEffectsFor(allResIds) : undefined;
    store.loadSampleMap(effects);
    if (effects) {
      Promise.resolve(effects.redo()).catch((err: unknown) =>
        console.error('Lamca could not set aside previous PDFs.', err)
      );
    }
  }, [store, pdfEffectsFor]);

  const handleResetToBlank = useCallback(() => {
    const allResIds = store.workspace.resources.map((r) => r.id);
    const effects = allResIds.length > 0 ? pdfEffectsFor(allResIds) : undefined;
    store.resetToBlank(effects);
    if (effects) {
      Promise.resolve(effects.redo()).catch((err: unknown) =>
        console.error('Lamca could not set aside previous PDFs.', err)
      );
    }
  }, [store, pdfEffectsFor]);

  const handleImportBackup = useCallback(
    (raw: unknown) => {
      const oldIds = store.workspace.resources.map((r) => r.id);
      const effects = oldIds.length > 0 ? pdfEffectsFor(oldIds) : undefined;
      const result = store.importWorkspace(raw, effects);
      if (result.ok && effects) {
        Promise.resolve(effects.redo()).catch((err: unknown) =>
          console.error('Lamca could not clean up previous PDFs after backup restore.', err)
        );
      }
      return result;
    },
    [store, pdfEffectsFor]
  );

  // --- Undo and redo (up to 10 steps) ---
  const { undo, redo } = store;
  const runHistoryCommand = useCallback(
    (kind: 'undo' | 'redo') => {
      if (isEditingText()) {
        document.execCommand(kind);
        return;
      }
      void (kind === 'undo' ? undo() : redo());
    },
    [undo, redo]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) {
        if (isEditingText()) return;
        e.preventDefault();
        void undo();
      } else if ((key === 'z' && e.shiftKey) || (!IS_MAC && key === 'y' && !e.shiftKey)) {
        if (isEditingText()) return;
        e.preventDefault();
        void redo();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [undo, redo]);

  useEffect(() => {
    return desktop.onMenuCommand((command) => {
      if (command === 'undo' || command === 'redo') runHistoryCommand(command);
      else if (command === 'tutorial') openTutorial();
      else if (command === 'import-pack') setMapPack({ mode: 'import' });
      else if (command === 'export-pack') setMapPack({ mode: 'export' });
      else if (command === 'backup') setBackupOpen(true);
    });
  }, [desktop, runHistoryCommand, openTutorial]);

  return (
    <div className="h-screen bg-[var(--bg-canvas)] text-[var(--ink-primary)] flex flex-col overflow-hidden">
      <TopBar
        tabs={store.workspace.tabs}
        activeTabId={store.activeTab.id}
        subMode={subMode}
        onChangeSubMode={setSubMode}
        documentCount={docLib.documents.length}
        theme={theme}
        onToggleTheme={handleToggleTheme}
        continueRec={continueRec}
        recallEnabled={recallEnabled}
        recallDueCount={dueRecallTopics.length}
        onToggleRecallEnabled={handleToggleRecallEnabled}
        onStartRecall={() => setRecallOpen(true)}
        onSwitchTab={store.setActiveTabId}
        onCreateTab={store.createTab}
        onRenameTab={store.renameTab}
        onDeleteTab={(tabId) => deleteWithPdfs('tab', tabId)}
        onJumpToContinue={(rec) => requestNodeFocus(rec.nodeId)}
        showAddSkill={store.workspace.skills.some((s) => s.tabId === store.activeTab.id)}
        onOpenAddSkill={() => setAddSkillOpen(true)}
        onOpenShare={() => setMapPack({ mode: 'export' })}
        canUndo={store.canUndo}
        canRedo={store.canRedo}
        undoLabel={store.undoLabel}
        redoLabel={store.redoLabel}
        onUndo={() => void store.undo()}
        onRedo={() => void store.redo()}
        onOpenTutorial={openTutorial}
      />

      {store.saveProblem && (
        <SaveProblemBanner
          problem={store.saveProblem}
          onShowDataFolder={() => void desktop.showDataFolder()}
        />
      )}

      <main className="flex-1 flex overflow-hidden">
        <KnowledgeGraphView
          activeTabId={store.activeTab.id}
          activeTabName={store.activeTab.name}
          subMode={subMode}
          onChangeSubMode={setSubMode}
          theme={theme}
          skills={store.workspace.skills}
          subjects={store.workspace.subjects}
          resources={store.workspace.resources}
          pdfDocs={docLib.documents}
          pdfTextsLoading={docLib.textsLoading}
          onNeedPdfText={docLib.loadTexts}
          pdfUploadProgress={docLib.uploadProgress}
          pdfError={docLib.uploadError}
          pdfNotice={docLib.uploadNotice}
          allResourceOptions={allResourceMoveOptions}
          externalFocusNodeRequest={focusNodeRequest}
          topicIndex={topicIndex}
          learnFirstLinks={store.activeLearnFirstLinks}
          learningPath={learningPath}
          continueNodeId={continueRec?.nodeId ?? null}
          onAddLearnFirstLink={store.addLearnFirstLink}
          onRemoveLearnFirstLink={store.removeLearnFirstLink}
          onDismissPdfError={docLib.clearFeedback}
          onAttachPdf={handleAttachPdf}
          onDeletePdf={handleDeletePdf}
          onReassignPdf={handleReassignPdf}
          onOpenPdfPage={handleOpenPdfPage}
          onCreateSkill={store.createSkill}
          onLoadSampleMap={handleLoadSampleMap}
          onRenameSkill={store.renameSkill}
          onDeleteSkill={(id) => deleteWithPdfs('skill', id)}
          onCreateSubjects={store.createSubjects}
          onRenameSubject={store.renameSubject}
          onMoveSubject={moveSubjectWithPdfs}
          onDeleteSubject={(id) => deleteWithPdfs('subject', id)}
          onCreateResources={store.createResources}
          onRenameResource={store.renameResource}
          onMoveResource={moveResourceWithPdfs}
          onUpdateResourceNotes={store.updateResourceNotes}
          onUpdateResourceSketches={store.updateResourceSketches}
          onSetResourceDone={store.setResourceDone}
          onDeleteResource={(id) => deleteWithPdfs('resource', id)}
          onAddResourceLink={store.addResourceLink}
          onRemoveResourceLink={store.removeResourceLink}
          onLogResourceTime={(resId, mins, source, note, opts) =>
            store.logResourceTime(resId, mins, source, note, {
              ...opts,
              docContext: opts?.docContext ?? resolveDocContextForResource(resId),
            })
          }
          onRemoveResourceTimeLog={store.removeResourceTimeLog}
        />
      </main>

      <AddSkillModal
        open={addSkillOpen}
        onClose={() => setAddSkillOpen(false)}
        onCreate={(input) => {
          const created = store.createSkill(input);
          if (created) {
            requestNodeFocus(created.focusNodeId);
          }
        }}
      />

      <PdfPageViewerModal
        doc={openPdf?.doc ?? null}
        initialPage={openPdf?.pageNumber ?? 1}
        keyword={openPdf?.keyword}
        matchedPages={openPdf?.matchedPages}
        resource={
          openPdf?.resourceId
            ? store.workspace.resources.find((r) => r.id === openPdf.resourceId) ?? null
            : openPdf?.doc.resourceId
              ? store.workspace.resources.find((r) => r.id === openPdf.doc.resourceId) ?? null
              : null
        }
        allResourceOptions={pdfViewerReassignOptions}
        loadBinary={docLib.loadDocumentBinary}
        onPageChange={handlePdfPageChange}
        onCaptureNote={
          openPdf?.resourceId
            ? (formattedNote) => store.appendResourceNote(openPdf.resourceId!, formattedNote)
            : undefined
        }
        onUpdateResourceNotes={store.updateResourceNotes}
        onUpdateResourceSketches={store.updateResourceSketches}
        onReassignPdf={(docId, target) => void handleReassignPdf(docId, target)}
        onClose={() => setOpenPdf(null)}
      />

      <RecallQueueModal
        open={recallOpen}
        dueItems={dueRecallTopics}
        earlyPracticeItems={earlyPracticeRecallTopics}
        loadBinary={docLib.loadDocumentBinary}
        onCompleteTopic={({
          resourceId,
          rating,
          recallNotes,
          recallSketch,
          appendToNotebookNotes,
          isEarlyPractice,
        }) => {
          const res = store.workspace.resources.find((r) => r.id === resourceId);
          const nowIso = new Date().toISOString();
          const mergedNotes =
            res && appendToNotebookNotes && recallNotes.trim()
              ? buildRecallMergedNotes(res.referenceNotes ?? '', recallNotes, nowIso)
              : undefined;
          store.recordResourceRecall(resourceId, rating, recallNotes, nowIso, {
            mergedNotes,
            recallSketch,
            isEarlyPractice,
          });
          setRecallNowMs(Date.now());
        }}
        onClose={() => setRecallOpen(false)}
      />

      <MapPackModal
        state={mapPack}
        workspace={store.workspace}
        activeTabId={store.activeTab.id}
        tabPdfs={docLib.documents}
        onLoadPdfsForShare={() => docLib.exportTabPdfs(store.activeTab.id)}
        onClose={() => setMapPack(null)}
        onImport={handleImportSharedMap}
      />

      <BackupModal
        open={backupOpen}
        workspace={store.workspace}
        onClose={() => setBackupOpen(false)}
        onImport={handleImportBackup}
        onResetBlank={handleResetToBlank}
      />

      <TutorialModal open={tourOpen} onClose={() => setTourOpen(false)} />

      <StartupNotice
        report={store.startupReport}
        onShowDataFolder={() => void desktop.showDataFolder()}
        onRetryLoad={store.retryLoadWorkspace}
        onDismiss={store.dismissStartupReport}
      />

      <UndoToast
        notice={store.notice}
        onUndo={() => void store.undo()}
        onRedo={() => void store.redo()}
        onDismiss={store.dismissNotice}
      />

      {infoToast && !store.notice && (
        <div
          role="status"
          aria-live="polite"
          data-testid="info-toast"
          className="fixed bottom-5 right-5 z-50 flex items-center gap-3 px-4 py-3 rounded-xl ink-card max-w-md"
        >
          <span className="text-xs font-semibold text-[var(--ink-primary)]">{infoToast}</span>
          <button
            type="button"
            onClick={() => setInfoToast(null)}
            aria-label="Dismiss notification"
            className="text-xs font-bold text-[var(--ink-muted)] hover:text-[var(--ink-primary)]"
          >
            ✕
          </button>
        </div>
      )}
    </div>
  );
}

export default function App() {
  if (!isElectronDesktop()) {
    return <DesktopRequiredScreen />;
  }
  return <DesktopApp />;
}
