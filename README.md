# Lamca

Lamca helps you learn something complex without getting lost.

You build a map of what you want to learn: the **Skills** you want and the **Resources** you
learn from (books, courses, videos, projects). When a Skill grows big, you can group its
Resources into **Subjects**, but you don't have to. Lamca shows the map in 3D, so you can see how the pieces fit together, and it keeps track of your study time
and progress.

Everything stays on your own computer. There is no account, no cloud and no AI inside the app.

![Lamca's 3D map with two Skills, their Subjects and Resources](docs/screenshot.png)

## What you can do

- **Map anything.** Add as many Skills and Resources as you like, or paste a whole list at
  once, one name per line. Subjects are optional groups inside a Skill. The whole map is always
  visible.
- **See how it connects** in a 3D map you can turn, zoom and click.
- **Show what to learn first.** Open any topic and use **Learn first** to pick the topics that
  should come before it, even from another Skill. They appear as arrows on the map, and
  selecting a topic lights up what it needs and what builds on it. Lamca refuses a link that
  would make a loop.
- **Know what to study next.** **Continue learning**, at the top, suggests the next Resource
  whose learn-first topics are done, and **Path** lists every Resource in a good order. Nothing
  is ever locked: you can open anything on the map.
- **Share your maps.** **File → Share This Map as a Map Pack** saves a map as a file anyone can
  add with **File → Import Map Pack**. Packs never include your study time, progress or PDFs.
- **Study with focus.** Press **Start** on a Resource and **Stop** when you are done; the time is
  saved. The timer bar can turn it into a 25-minute countdown, and Focus Studio hides your notes
  so you practise recalling them. Tick **Done** when you have finished a Resource.
- **Keep PDFs with your Resources.** Attach a PDF under a Resource's **More**, search every page
  of every PDF for a word in **Documents**, and save notes from any page.
- **Undo anything.** Every change can be undone and redone, from the Undo and Redo buttons or
  with Ctrl+Z and Ctrl+Shift+Z (⌘Z and ⇧⌘Z on a Mac).
- **Back up** your maps to one file with **File → Back Up or Restore Maps**, and import them
  again later.

The **?** button opens a one-minute tour.

## Download

Click the link for your computer to download the newest version:

| Computer | Download |
| --- | --- |
| Windows 10 or 11 | [Lamca-Setup.exe](https://github.com/RUHAANULHAQUE/project-lamca/releases/latest/download/Lamca-Setup.exe) |
| Ubuntu, Debian and similar | [Lamca-linux-amd64.deb](https://github.com/RUHAANULHAQUE/project-lamca/releases/latest/download/Lamca-linux-amd64.deb) |
| Fedora and similar | [Lamca-linux-x86_64.rpm](https://github.com/RUHAANULHAQUE/project-lamca/releases/latest/download/Lamca-linux-x86_64.rpm) |
| Other Linux | [Lamca-linux-x86_64.AppImage](https://github.com/RUHAANULHAQUE/project-lamca/releases/latest/download/Lamca-linux-x86_64.AppImage) |

Older versions, release notes and checksums are on the
[Releases page](https://github.com/RUHAANULHAQUE/project-lamca/releases).

There is no Mac installer yet. On a Mac, you can [build Lamca yourself](#build-from-source).

Lamca never checks for updates on its own. To see if there is a newer version, use
**Help → Check for Updates**, which opens this Releases page in your browser.

### Your computer may warn you

Lamca's installers are not code-signed yet, because signing needs a paid certificate. Your
computer may warn you the first time. The code is open, so you can also
[build Lamca yourself](#build-from-source).

- **Windows:** if you see "Windows protected your PC", click **More info**, then **Run anyway**.
- **Linux (.deb):** install it with `sudo apt install ./Lamca-linux-amd64.deb`.
- **Linux (.rpm):** install it with `sudo dnf install ./Lamca-linux-x86_64.rpm`. Lamca
  then appears in your app menu.
- **Linux (AppImage):** make the file executable (`chmod +x Lamca-*.AppImage`) and run it. If
  it does not start, install FUSE 2 (on Ubuntu: `sudo apt install libfuse2`, or `libfuse2t64`
  on Ubuntu 24.04 and newer; on Fedora: `sudo dnf install fuse-libs`). The `.deb` or `.rpm`
  is the easier choice.

## Where your data lives

Lamca saves your maps as plain files in a data folder. Use **File → Show Data Folder** to open it.

| Computer | Data folder |
| --- | --- |
| Windows | `%APPDATA%\Lamca\data` |
| macOS | `~/Library/Application Support/Lamca/data` |
| Linux | `~/.config/Lamca/data` |

- `workspace.json` holds your maps, learn-first links, notes and study time.
- `settings.json` holds a timer that is running or paused.
- `pdfs/` holds the PDFs you attached (up to 15 MB each), with the text Lamca uses to search
  them. When you remove a PDF or delete its Resource, the PDF waits in `pdfs/trash/` so
  **Undo** can bring it back, and it is deleted when Lamca closes. If Lamca finds a PDF whose
  Resource no longer exists when it starts, it moves it to `pdfs/orphaned/` rather than
  deleting it.
- `workspace.previous.json` is a copy of your maps from the last time Lamca opened.
- `backups/` keeps one copy of your maps for each of the last 7 days you opened Lamca.

If Lamca ever can't read your maps, it never overwrites them. It keeps the file under another
name (`workspace.unreadable-….json`), tells you where it is, and starts with an empty map. To go
back to an earlier day, use **File → Back Up or Restore Maps** and import a file from `backups/`.

To back up, copy this folder, or use **File → Back Up or Restore Maps → Export backup** in the
app (the export holds your maps, not your PDFs). Uninstalling Lamca does not delete this folder.

Lamca 0.2 saves maps in a newer format than 0.1, so Lamca 0.1 can't open them after you update.
It refuses the file rather than overwrite it. To go back to 0.1, import a copy from `backups/`
that was saved before you updated. Lamca 0.4 saves maps in a newer format again, because a
Resource no longer needs a Subject. Lamca 0.3 refuses those maps in the same safe way; to go
back to 0.3, import a copy from `backups/` saved before you updated.

## Map packs

A map pack is one map saved as a `.lamca-pack.json` file, so you can share it with other
learners. It holds the map's Skills, Subjects and Resources, their web links, checklists and time
goals, and the learn-first links between them. Your notes go in only if you tick
**Include my notes**. Study time, progress, ticks, dates and PDFs always stay out.

Importing a pack adds it as a new map with nothing done yet, and never changes your other maps.
Lamca checks everything in a pack and skips anything it can't use, such as a web link that isn't
`http` or `https`. To write a pack by hand, see [the map pack format](docs/map-packs.md).

## Build from source

You need [Node.js](https://nodejs.org) 22.18 or newer.

```sh
git clone https://github.com/RUHAANULHAQUE/project-lamca.git
cd project-lamca
npm ci
npm run app     # build Lamca and open the desktop app
npm run dist    # build an installer for your computer into release/
```

Lamca runs only as a desktop app, because it keeps your maps as files on your computer.

## How Lamca is designed

- **Simple and intuitive.** Every feature should be easy to understand. Nothing convoluted.
- **Local-first.** No accounts, no cloud and no tracking. Lamca makes no network requests of its
  own.
- **No AI models inside.** Lamca teaches through proven learning techniques, not chatbots.
- **The whole map is always visible.** Nothing is locked behind progress.

## What's next

Lamca 0.2 adds learn-first links, the suggested path and map packs. Lamca 0.2.1 makes saving
safer (it warns you if a save fails) and fits maps with a few hundred Resources on screen.
Lamca 0.3 makes everyday use simpler: a short Resource card with Start, Stop and Done, lists
pasted in one go, fewer buttons, a shorter tour, and an `.rpm` for Fedora. Lamca 0.4 makes
Subjects optional, so a Resource can sit straight under its Skill, moves sharing and backups
into the File menu, and stops the tour from opening by itself. Planned next: tests, flashcards
and spaced retrieval, small build projects, and consistency and effort meters.

## Contributing

Contributions are welcome. See [CONTRIBUTING.md](CONTRIBUTING.md) to get started.

## License

Lamca is open source under the [MIT License](LICENSE).
