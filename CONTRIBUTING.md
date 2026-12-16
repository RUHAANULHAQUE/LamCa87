# Contributing to Lamca

Thank you for helping. Lamca is a local-first desktop app that helps people learn complex things
by mapping them. This guide explains how to run it, how the code is organised, and what a
change needs before it can be merged.

## Ground rules

Every change should keep these true:

1. **Simple and intuitive.** If a feature needs a manual, it is too complicated. Prefer one clear
   way of doing something over several clever ones.
2. **Local-first.** No accounts, no servers, no analytics. Lamca must not make network requests
   of its own. Links the user clicks open in their normal browser.
3. **No AI models inside the app.** No LLM APIs or bundled models.
4. **The whole map is always visible.** Nothing is locked behind progress.
5. **Every change can be undone.** See [Undo and redo](#undo-and-redo).

## Run it

You need Node.js 22.18 or newer.

```sh
npm ci
npm run app       # build, then open the desktop app
npm run dev       # the live-reload server that `npm run app:dev` loads
npm run app:dev   # the desktop app with live reload (run `npm run dev` first, in another terminal)
npm run dist      # build an installer for your computer into release/
```

To keep test data away from your real maps, start the desktop app with another data folder:

```sh
LAMCA_USER_DATA_DIR=/tmp/lamca-test npm run app
```

## Check your change

Run these before you open a pull request. GitHub Actions runs them too.

```sh
npm run lint   # type check
npm test       # unit tests
npm run build  # production build
```

Tests use Node's built-in test runner. Put them next to the code they test, named
`*.test.ts` (see `src/lib`). Logic that can be tested without a browser belongs in `src/lib`.

### Desktop checks

`npm run e2e` builds the app, then opens the real desktop app and clicks through it like a
learner: first launch, PDFs, undo, learn-first links, map packs, saving, and a 300-Resource map.
Each file in `e2e/` prints PASS or FAIL for each check, and saves screenshots and the console
log in `e2e-results/`. GitHub Actions runs them on every pull request.

```sh
npm run e2e              # every file in e2e/
npm run e2e -- saving    # only e2e/saving.e2e.cjs
xvfb-run -a npm run e2e  # on Linux without a screen
```

Each run uses a new temporary data folder, so your own maps are never touched. To check a
packaged build, set `LAMCA_E2E_EXECUTABLE` to its program file.

## How the code is organised

| Folder | What it holds |
| --- | --- |
| `src/components` | The React interface: the 3D map, Documents, panels and dialogs |
| `src/hooks` | State: the workspace store (with undo), PDFs, the study timer |
| `src/lib` | Logic and storage, with unit tests |
| `src/types` | Shared TypeScript types |
| `electron` | The desktop app: `main.cjs` (window, menu, files) and `preload.cjs` |
| `e2e` | Desktop checks that drive the real app (`npm run e2e`) |
| `build` | The app icon used for installers |
| `.github/workflows` | Checks on every pull request, and installer builds for releases |

### Where data is saved

- Lamca runs only as a desktop app. `electron/main.cjs` saves `workspace.json`,
  `settings.json` (the running timer and which tour was seen) and the `pdfs/` folder in the
  user's data folder. The page reaches these files only through the small `window.lamca` API in
  `electron/preload.cjs` (typed in `src/lib/desktop.ts`). Opened in a plain browser, the page
  only says how to get the app (`src/main.tsx`).
- The file layout and every read and write live in `electron/files.cjs`, which is plain Node.js
  and tested in `electron/files.test.cjs`.

If you change the shape of the saved data, make sure files saved by older versions still load.
If older versions could not read the new shape, raise `CURRENT_SCHEMA_VERSION` in
`src/lib/masteryEngine.ts`. An older Lamca then refuses the file instead of touching it.

Loading never replaces saved data with an empty map. `validateWorkspaceImport` repairs damaged
records (and lists what it did) rather than rejecting the whole file. A file that can't be used
at all is moved aside before Lamca starts fresh (see `resolveStoredWorkspace`).

Saving is delayed by 0.3 s so typing doesn't write the file on every key. When the window
closes, `flushWorkspaceSave` first asks open editors to hand over what they hold (the
`lamca:flush-edits` event), then saves at once. If a save fails, Lamca shows a warning bar and
tries again every 15 seconds until it works, and once more when the window closes.

A PDF's details (`<id>.json`) are read at startup. Its page text (`<id>.text.json`) is read only
when someone searches in Documents. Removed PDFs wait in `pdfs/trash/` until Lamca closes, so
undo can bring them back without keeping them in memory.

### Learn-first links, the path and map packs

- `src/lib/learnFirst.ts` holds the rules for learn-first links: which links are allowed (no
  loops, no link between a topic and one inside it), what a selected topic needs and builds on,
  the suggested path and what **Continue learning** suggests. A link on a Skill or Subject covers
  everything inside it.
- `src/lib/mapPack.ts` writes and reads map packs. Packs come from other people, so the reader
  checks every field and skips what it can't use. The format is described in
  [docs/map-packs.md](docs/map-packs.md). If you change it, raise `MAP_PACK_VERSION` and keep
  reading older packs.
- Changes that move or delete topics must keep the links valid. The workspace store removes
  links that no longer fit and says so in the undo label.

### Undo and redo

All changes to the maps go through `commit(label, recipe)` in `src/hooks/useWorkspaceStore.ts`.
It records the workspace before and after the change, so the change can be undone and redone.
The label is what people see, for example `Undo: Renamed Subject to "Chords"`. Changes outside the workspace,
such as attaching or removing a PDF, are recorded with `recordExternalChange(label, undo, redo)`.
When a map change has work outside the workspace that belongs to it (deleting a Resource also
removes its PDFs), pass `effects: { undo, redo }` to `commit`, so both undo as one step.
The history itself lives in `src/lib/history.ts`.

### Desktop security

Keep `contextIsolation` and `sandbox` on, and `nodeIntegration` off. The page must not get
Node.js access. New messages between the page and `main.cjs` should check that they come from
Lamca's own page (see `handle()` in `main.cjs`) and validate what they receive.

## Releasing

1. Update `version` in `package.json` (for example `0.2.0`) and merge that change into `main`.
2. On GitHub, open **Actions → Release** and click **Run workflow** on `main`.
3. The workflow builds installers for Windows and Linux and creates a draft release
   named after the version, with the installers and a `SHA256SUMS.txt` file. It stops with an
   error if that version was already released.
4. Check the draft on the **Releases** page, edit the notes, and click **Publish**. Publishing
   creates the version tag, for example `v0.2.0`. Until you publish, nobody else can download
   it, and the README's download links keep pointing at the last published release.
5. Open the Releases page in a private browser window, where you are signed out, and check that
   the new installers are there.

The Release workflow also runs on pull requests that change the desktop app or its packaging,
so you can download and try the installers from the workflow run before merging.
