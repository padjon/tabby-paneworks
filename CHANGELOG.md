# Changelog

## 1.2.x

- Pane names in the sidebar and pane labels drop the "OC | " prefix opencode puts in its titles.
- The sidebar is resizable: drag its right edge (150-600 px). The width is remembered and shared by all workspaces.
- Open in VS Code works for WSL folders when WSL's own `code` isn't on its PATH (e.g. `appendWindowsPath=false`): the Windows VS Code opens the folder remotely.
- WSL panes keep their folder after a restart and in Tabby's own splits (the `--cd` argument was removed after the startup command ran).
- Workspace tabs are no longer restored by Tabby (no "History restored" under a fresh shell): workspaces with "Launch on startup" open fresh from their settings, and their tab is pinned.
- Every local pane gets `PANEWORKS_PANE=<workspace id>/<pane id>` in its environment (also passed into WSL), so programs can recognise the pane, e.g. to reopen the pane's last opencode session. Tabby's own splits of a pane don't get it.
- View all: panes are placed in reading order, row by row and left to right (3 panes: 1 2 on top, 3 below on the left; 4 panes: 1 2 / 3 4), instead of filling the left column first.
- A pane name replaces the program's title in the pane label instead of prefixing it (`C1`, not `C1 · Claude Code`); without a name the label still follows the title.
- After autostart, the workspace that was in front last (before the restart) is brought to the front again.
- Autostart: workspaces open right when Tabby is ready (about 0.3 s instead of about 5 s), one after another, each brought to the front until all its panes run: Tabby starts a shell only once it is on screen, so panes of background tabs never started.
- A workspace tab opened in the background starts its panes when it is first shown; startup commands wait for their shell however long it takes (before: dropped after 5 s).
- Startup trace with timestamps in `%APPDATA%\tabby\paneworks\trace.log` (reset on every Tabby start).
- Autostarted workspace tabs open in the order you last arranged them (remembered whenever tabs move, open or close).
- Autostarted workspace tabs are now actually pinned (the tab was looked up before Tabby had created it).
- WSL panes start in their folder with current Tabby versions: Tabby's own `--cd ~` (added when a shell has no Windows working directory) no longer overrides the pane's folder. WSL panes get a local Windows working directory (`%USERPROFILE%`), so WSL no longer warns "Failed to translate" for a network home drive.

## 1.1.x

- Startup commands now also run in panes Tabby restores after a restart (before, only the panes that weren't on screen got theirs).
- Startup commands are typed once the shell's startup output has gone quiet, instead of 100 ms after its first output, so they no longer get lost or mangled while the shell is still starting.
- View all: panes keep as much height as possible. They go side by side up to "Maximum columns" (workspace menu, default 2), then stack inside the columns, left column first: 2 panes are 2 full-height columns; 3 panes are a split left column and a full-height right pane; 4 are 2 x 2.
- Workspace list (toolbar button / F1): "New workspace" is always the last entry, under its own heading, also while filtering.

## 1.1.0

- Views: a workspace can have several views, each with its own set of switched-on panes. Select a view in the sidebar; the pane switches apply to the selected view. Views can be added, renamed, duplicated and deleted. Existing workspaces get one view, "Default", with their current switches.
- Edit settings in VS Code (workspace menu): the workspace as a JSON file, applied on every save, kept in sync with the sidebar.
- Copy button in the sidebar header: copies the project folder path. Copy settings file path (workspace menu): copies the path of the workspace's JSON settings file.
- New workspace asks for a profile, folder and startup command and creates 4 panes with them (number adjustable); the workspace is named after the folder, which becomes its project folder.
- New workspaces no longer get a random tab colour; pick one in the workspace menu.
- Duplicate in the pane editor: a copy of the pane right below it, switched on in the same views.

## 1.0.0

First release.

- Workspaces as ordered lists of terminal panes (profile, folder, startup command, optional name and label colour).
- "View all": automatic grid from a minimum pane size; adapts to window and sidebar size.
- Focus view: one pane alone, full size.
- Sidebar in every workspace tab: workspace menu, pane list with live titles, on/off switches, drag-and-drop order, inline pane editor (save, restart in place, remove), NEW marker for hidden panes with new output.
- Every pane starts with the workspace; hiding is only visual, hidden panes keep running.
- Pane labels follow the title the running program sets; the tab shows the workspace name.
- Toolbar button to open, bring to front and create workspaces.
- Pane frames, bright resize handles, label colours with readable text.
