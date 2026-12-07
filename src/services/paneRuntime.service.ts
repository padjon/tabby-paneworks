import { Injectable } from '@angular/core'
import { AppService, BaseTabComponent, SplitTabComponent } from 'tabby-core'
import { BaseTerminalTabComponent } from 'tabby-terminal'
import { merge, of, timer, Subject } from 'rxjs'
import { catchError, debounceTime, first, timeout } from 'rxjs/operators'
import { DISPLAY_NAME } from '../build-config'
import { findPane, formatPaneLabel, PANE_ENV, parsePaneMarker } from '../models/workspace.model'
import { WorkspaceEditorService } from './workspaceEditor.service'
import { short, trace } from '../trace'

export interface PendingCommand {
  paneId: string
  command?: string
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type TerminalTab = BaseTerminalTabComponent<any>

/**
 * A split tab is scanned when it reports initialized, whenever a pane is added,
 * and again after these delays, so panes that come up slowly are never missed.
 * Each pane is handled once (attachedPanes), so extra scans are free.
 */
const RESCAN_DELAYS_MS = [0, 300, 1000, 3000, 8000]

/**
 * The startup command is typed once the shell has gone quiet: no output for QUIET_MS
 * (its startup scripts, banner and prompt are done). If the shell printed nothing within
 * NO_OUTPUT_MS (or already printed its prompt before we watched), it counts as quiet then.
 * After MAX_WAIT_MS the command is sent anyway (a shell that never stops printing).
 */
const QUIET_MS = 500
const NO_OUTPUT_MS = 3000
const MAX_WAIT_MS = 15000

/**
 * Runtime behaviour of workspace panes, found by the hidden marker in their profile group:
 * - sends the pane's startup command once, after the shell's startup output has gone quiet;
 *   also for panes Tabby restores after a restart (Paneworks didn't create them, so no
 *   command was queued for them);
 * - keeps the outer tab titled with the workspace name;
 * - keeps the pane label (Tabby shows a pane's custom title inside the split)
 *   in sync with the title the program sets, unless the pane has a name (then the name).
 *   A manual "Rename pane" stops the sync for that pane.
 *
 * Module-level singleton for the app lifetime; subscriptions intentionally run forever.
 */
@Injectable()
export class PaneRuntimeService {
  /** Emitted whenever a split tab containing Paneworks panes is scanned (may repeat). */
  readonly workspaceSplitFound$ = new Subject<{ split: SplitTabComponent, workspaceId: string }>()

  private pendingCommands = new Map<string, PendingCommand>()
  private watchedSplits = new WeakSet<SplitTabComponent>()
  private attachedPanes = new WeakSet<BaseTabComponent>()
  /**
   * Pane ids that had a terminal in this app session. A pane seen for the first time
   * without a queued command was restored by Tabby (after a restart) and gets its startup
   * command from the workspace. A later terminal with a known id (Tabby's own split of a
   * pane) doesn't; panes Paneworks creates queue their command explicitly.
   */
  private seenPaneIds = new Set<string>()

  constructor(
    private app: AppService,
    private workspaces: WorkspaceEditorService
  ) {
    this.app.tabOpened$.subscribe((tab) => this.onTabOpened(tab))
  }

  registerCommands(commands: PendingCommand[]): void {
    for (const cmd of commands) {
      this.pendingCommands.set(cmd.paneId, cmd)
    }
  }

  private onTabOpened(tab: BaseTabComponent): void {
    if (tab instanceof SplitTabComponent) {
      this.watchSplit(tab)
    } else if (tab instanceof BaseTerminalTabComponent) {
      this.processPane(tab, null)
    }
  }

  private watchSplit(split: SplitTabComponent): void {
    if (this.watchedSplits.has(split)) return
    this.watchedSplits.add(split)

    const scan = () => this.scanSplit(split)
    // initialized$ completes once the layout exists (also immediately if it already did)
    split.initialized$?.subscribe({ complete: scan })
    split.tabAdded$?.subscribe(() => scan())
    for (const delay of RESCAN_DELAYS_MS) {
      setTimeout(scan, delay)
    }
  }

  private scanSplit(split: SplitTabComponent): void {
    for (const tab of split.getAllTabs()) {
      if (tab instanceof BaseTerminalTabComponent) {
        this.processPane(tab, split)
      }
    }
  }

  private processPane(tab: TerminalTab, split: SplitTabComponent | null): void {
    const marker = parsePaneMarker(tab.profile?.group)
    if (!marker) return

    if (split) {
      this.pinSplitTitle(split, marker.workspaceId)
      this.workspaceSplitFound$.next({ split, workspaceId: marker.workspaceId })
    }

    if (this.attachedPanes.has(tab)) return
    this.attachedPanes.add(tab)

    trace('pane found', { ws: short(marker.workspaceId), pane: short(marker.paneId), session: !!tab.session, queued: this.pendingCommands.has(marker.paneId) })
    const firstSeen = !this.seenPaneIds.has(marker.paneId)
    this.seenPaneIds.add(marker.paneId)
    if (firstSeen && !this.pendingCommands.has(marker.paneId)) {
      this.queueRestoredCommand(marker.workspaceId, marker.paneId)
    }

    this.attachLabelSync(tab, marker.workspaceId, marker.paneId)
    this.dropPaneEnvAfterStart(tab)
    this.runPendingCommand(tab, marker.paneId)
  }

  /**
   * Once the shell runs, PANEWORKS_PANE is removed from the tab's (in-memory) profile:
   * Tabby's own split copies that profile, and the split is not this pane, so it must not
   * write the pane's remembered opencode session. Paneworks' own (re)starts rebuild the env.
   */
  private dropPaneEnvAfterStart(tab: TerminalTab): void {
    const drop = () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const env = (tab as any).profile?.options?.env as Record<string, string> | undefined
      if (!env || !(PANE_ENV in env)) return
      delete env[PANE_ENV]
      if (typeof env.WSLENV === 'string') {
        const rest = env.WSLENV.split(':').filter((v) => v && v !== PANE_ENV).join(':')
        if (rest && rest !== '%WSLENV%') env.WSLENV = rest
        else delete env.WSLENV
      }
    }
    if (tab.session) {
      drop()
      return
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sessionChanged$ = (tab as any).sessionChanged$
    sessionChanged$?.pipe(first((s: unknown) => !!s), timeout(10000), catchError(() => of(null)))
      .subscribe(() => drop())
  }

  /** A pane Tabby restored: queue its startup command from the workspace. */
  private queueRestoredCommand(workspaceId: string, paneId: string): void {
    const workspace = this.workspaces.getWorkspace(workspaceId)
    const command = workspace ? findPane(workspace, paneId)?.startupCommand : undefined
    if (!command) return
    console.log(`[${DISPLAY_NAME}] Restored pane, queuing its startup command:`, command)
    this.pendingCommands.set(paneId, { paneId, command })
  }

  /**
   * Workspace tabs are left out of Tabby's saved session (no restore, no "History restored"):
   * a restored shell under old scrollback has lost its folder and command. Workspaces open
   * fresh from their settings instead ("Launch on startup"). Only the save path (includeState)
   * is blocked; duplicating a tab still gets a token.
   */
  private excludeFromRecovery(split: SplitTabComponent): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const splitAny = split as any
    if (splitAny.paneworksNoRecovery) return
    splitAny.paneworksNoRecovery = true
    const original = split.getRecoveryToken.bind(split)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    splitAny.getRecoveryToken = async (options?: any) => (options?.includeState ? null : original(options))
  }

  /** The outer tab shows the workspace name and ignores pane titles. */
  private pinSplitTitle(split: SplitTabComponent, workspaceId: string): void {
    this.excludeFromRecovery(split)
    const name = this.workspaces.getWorkspace(workspaceId)?.name
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ;(split as any).disableDynamicTitle = true
    if (name && split.title !== name) {
      split.setTitle(name)
    }
  }

  private attachLabelSync(tab: TerminalTab, workspaceId: string, paneId: string): void {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const tabAny = tab as any
    tabAny.disableDynamicTitle = false

    let lastLabel: string = tab.customTitle
    let active = true

    const update = () => {
      if (!active) return
      if (tab.customTitle !== lastLabel) {
        // The user renamed the pane: their name wins from now on
        active = false
        return
      }
      const workspace = this.workspaces.getWorkspace(workspaceId)
      const paneName = workspace ? findPane(workspace, paneId)?.name : undefined
      const label = formatPaneLabel(paneName, tab.title)
      if (!label || label === tab.customTitle) return
      lastLabel = label
      if (typeof tabAny.setCustomTitle === 'function') {
        tabAny.setCustomTitle(label)
      } else {
        tab.customTitle = label
      }
    }

    // The terminal calls this.setTitle(title) for every title the program sends.
    // titleChange$ can't be used: it emits the display title, which is the
    // (unchanged) custom title, and is filtered by distinctUntilChanged.
    const originalSetTitle = tab.setTitle.bind(tab)
    tab.setTitle = (title: string) => {
      originalSetTitle(title)
      update()
    }
    update()
  }

  private runPendingCommand(tab: TerminalTab, paneId: string, waitedForSession = false): void {
    const pending = this.pendingCommands.get(paneId)
    if (!pending?.command) return
    this.pendingCommands.delete(paneId)
    const command = pending.command

    const send = () => {
      trace('send command', { pane: short(paneId), command, session: !!tab.session })
      tab.sendInput(command + '\r')
    }

    // No session yet: wait for it, however long. A pane that isn't on screen starts its
    // shell only once it is shown (a workspace tab opened in the background)
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sessionChanged$ = (tab as any).sessionChanged$
    if (!tab.session && sessionChanged$ && !waitedForSession) {
      this.pendingCommands.set(paneId, pending)
      trace('waiting for the shell', { pane: short(paneId) })
      sessionChanged$.pipe(
        first((s: unknown) => !!s),
      ).subscribe((s: unknown) => {
        trace(s ? 'session started' : 'no session after 5 s', { pane: short(paneId) })
        this.runPendingCommand(tab, paneId, true)
      })
      return
    }

    // Wait until the shell has gone quiet (startup scripts and prompt done), then send.
    // timer(NO_OUTPUT_MS) starts the quiet window for a shell that prints nothing
    // (or printed its prompt before we subscribed).
    if (tab.session?.output$) {
      merge(tab.session.output$, timer(NO_OUTPUT_MS)).pipe(
        debounceTime(QUIET_MS),
        first(),
        timeout(MAX_WAIT_MS),
        catchError(() => of(null))
      ).subscribe(() => send())
    } else {
      trace('no session output stream, sending blind in 3 s', { pane: short(paneId) })
      setTimeout(send, NO_OUTPUT_MS)
    }
  }
}
