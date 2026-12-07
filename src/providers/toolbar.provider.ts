import { Injectable } from '@angular/core'
import { BaseTabComponent, ToolbarButtonProvider, ToolbarButton, AppService, HotkeysService, SelectorService, SelectorOption } from 'tabby-core'
import { WorkspaceEditorService } from '../services/workspaceEditor.service'
import { LayoutService } from '../services/layout.service'
import { DISPLAY_NAME, IS_DEV } from '../build-config'
import { OPEN_MENU_HOTKEY } from './hotkey.provider'
import { debounceTime } from 'rxjs/operators'
import { short, trace } from '../trace'

const ICON_GRID = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <rect x="3" y="3" width="7" height="7"/>
  <rect x="14" y="3" width="7" height="7"/>
  <rect x="14" y="14" width="7" height="7"/>
  <rect x="3" y="14" width="7" height="7"/>
</svg>`

const ICON_BOLT = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
  <polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/>
</svg>`

const NEW_WORKSPACE = '__new__'
const NEW_GROUP = 'Create'

/**
 * The toolbar button (default hotkey F1): the entry point outside a workspace tab. Lists the workspaces
 * (open one, or bring it to the front if already open) and creates new ones.
 * Everything else is managed in the workspace tab's sidebar.
 */
@Injectable()
export class WorkspaceToolbarProvider extends ToolbarButtonProvider {
  constructor(
    private workspaceService: WorkspaceEditorService,
    private app: AppService,
    private layout: LayoutService,
    private selector: SelectorService,
    hotkeys: HotkeysService
  ) {
    super()
    hotkeys.hotkey$.subscribe((hotkey) => {
      if (hotkey === OPEN_MENU_HOTKEY) {
        this.showWorkspaceSelector()
      }
    })
    // Wait for Tabby to finish recovering tabs before launching startup workspaces
    trace('toolbar provider created', { tabs: this.app.tabs.length })
    this.waitForTabbyReady().then(() => {
      trace('Tabby ready', { tabs: this.app.tabs.length })
      this.workspaceService.cleanupOrphanedProfiles()
      this.launchStartupWorkspaces()
    })
  }

  /**
   * Resolves once Tabby is ready: its ready$ fires after the tabs it restores are open
   * (workspace tabs aren't restored, see PaneRuntimeService). Launching right then, instead
   * of polling the tab count, saves seconds while Tabby is still busy starting.
   * Tabby versions without ready$: fall back to waiting until the tab count is stable.
   */
  private waitForTabbyReady(): Promise<void> {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const ready$ = (this.app as any).ready$
    if (ready$?.subscribe) {
      return new Promise((resolve) => ready$.subscribe({ complete: () => resolve(), next: () => resolve() }))
    }
    return new Promise(resolve => {
      let lastTabCount = -1
      const checkStable = () => {
        const currentCount = this.app.tabs.length
        if (currentCount === lastTabCount) {
          resolve()
        } else {
          lastTabCount = currentCount
          setTimeout(checkStable, 300)
        }
      }
      setTimeout(checkStable, 500)
    })
  }

  private async launchStartupWorkspaces(): Promise<void> {
    // In the order their tabs had last (see trackStartupOrder); new ones after, in list order
    const order = this.workspaceService.getStartupOrder()
    const rank = (id: string) => {
      const i = order.indexOf(id)
      return i < 0 ? Number.MAX_SAFE_INTEGER : i
    }
    const startup = this.workspaceService.getWorkspaces()
      .map((w, i) => ({ w, i }))
      .filter(({ w }) => w.launchOnStartup)
      .sort((a, b) => rank(a.w.id) - rank(b.w.id) || a.i - b.i)
      .map(({ w }) => w)
    trace('autostart order', startup.map((w) => w.name))
    const opened: BaseTabComponent[] = []
    for (const workspace of startup) {
      if (this.layout.findOpenTab(workspace.id)) {
        trace('autostart: already open', workspace.name)
        console.log(`[${DISPLAY_NAME}] Workspace "${workspace.name}" already open, skipping`)
        continue
      }
      trace('autostart: opening', workspace.name)
      const tab = await this.layout.openWorkspace(workspace.id)
      trace('autostart: opened', { name: workspace.name, tab: !!tab, panes: (tab as any)?.getAllTabs?.().length })
      if (!tab) continue
      // Autostarted workspaces are pinned (Tabby's own pin, kept left of the other tabs)
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const app = this.app as any
      if (typeof app.pinTab === 'function') app.pinTab(tab)
      opened.push(tab)
      // Shells only start on screen: show this workspace until all its panes run,
      // then open the next one
      this.app.selectTab(tab)
      await this.layout.whenStarted(tab)
      trace('autostart: panes started', workspace.name)
    }
    // Back to the workspace focused last (before the restart), else the first one
    const last = this.workspaceService.getLastFocused()
    const lastTab = last ? this.layout.findOpenTab(last) : null
    const focus = lastTab ?? opened[0]
    if (focus) this.app.selectTab(focus)
    trace('autostart: focused', { lastFocused: short(last), found: !!lastTab })
    trace('autostart done', { tabs: this.app.tabs.length })
    this.trackStartupOrder()
    this.trackLastFocused()
  }

  /** Remembers the workspace of the focused tab (from now on, so autostart's own switching doesn't count). */
  private trackLastFocused(): void {
    this.app.activeTabChange$.pipe(debounceTime(1000)).subscribe((tab) => {
      const id = tab ? this.layout.workspaceIdOf(tab) : null
      if (id) this.workspaceService.saveLastFocused(id).catch(() => { /* logged by the service */ })
    })
  }

  /**
   * Remembers the left-to-right order of the open autostart workspace tabs whenever tabs
   * change (moved, opened, closed), so the next start opens them in that order.
   * Autostart workspaces that aren't open keep their place relative to each other, at the end.
   */
  private trackStartupOrder(): void {
    this.app.tabsChanged$.pipe(debounceTime(1000)).subscribe(() => {
      const workspaces = this.workspaceService.getWorkspaces()
      const autostart = new Set(workspaces.filter((w) => w.launchOnStartup).map((w) => w.id))
      const open: string[] = []
      for (const tab of this.app.tabs) {
        const id = this.layout.workspaceIdOf(tab)
        if (id && autostart.has(id) && !open.includes(id)) open.push(id)
      }
      if (!open.length) return
      const rest = this.workspaceService.getStartupOrder().filter((id) => autostart.has(id) && !open.includes(id))
      const order = [...open, ...rest]
      const current = this.workspaceService.getStartupOrder()
      if (order.length === current.length && order.every((id, i) => id === current[i])) return
      this.workspaceService.saveStartupOrder(order).catch(() => { /* logged by the service */ })
    })
  }

  provide(): ToolbarButton[] {
    return [
      {
        icon: IS_DEV ? ICON_BOLT : ICON_GRID,
        title: DISPLAY_NAME,
        weight: 5,
        click: () => this.showWorkspaceSelector(),
      },
    ]
  }

  private async showWorkspaceSelector(): Promise<void> {
    const options: SelectorOption<string>[] = this.workspaceService.getWorkspaces().map((ws) => ({
      name: ws.name,
      description: `${ws.panes.length} panes${this.layout.findOpenTab(ws.id) ? ' · open' : ''}`,
      icon: ws.icon || 'columns',
      color: ws.color,
      result: ws.id,
    }))
    const newOption: SelectorOption<string> = {
      name: 'New workspace',
      description: 'Pick a profile, folder, command and number of panes (default 4)',
      icon: 'plus',
      color: undefined,
      result: NEW_WORKSPACE,
      // Own group: Tabby shows a group heading above it, the separator from the list.
      // Weight: sorted after the workspaces (weight 0) when nothing is typed.
      group: NEW_GROUP,
      weight: 1,
    }
    options.push(newOption)

    const result = this.app.showSelector(DISPLAY_NAME, options)
    this.pinOptionLast(newOption)
    const selected = await result
    if (selected === NEW_WORKSPACE) {
      await this.layout.createWorkspace()
    } else if (selected) {
      await this.layout.openWorkspace(selected)
    }
  }

  /**
   * Keeps `option` as the last entry while filtering. Tabby's selector re-sorts by match
   * quality and drops non-matching entries; there is no API for a pinned entry, so the open
   * selector's filter is wrapped. Uses Tabby internals: if they change, the entry is still
   * last when nothing is typed (weight), it just isn't pinned while filtering.
   */
  private pinOptionLast(option: SelectorOption<string>): void {
    try {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const modal = this.selector as any
      const instance = modal.current?.componentInstance
      if (!instance || typeof instance.onFilterChange !== 'function') return
      const original = instance.onFilterChange.bind(instance)
      instance.onFilterChange = () => {
        original()
        const list = instance.filteredOptions as unknown[]
        const index = list.indexOf(option)
        if (index >= 0) list.splice(index, 1)
        list.push(option)
        instance.selectedIndex = Math.max(0, Math.min(list.length - 1, instance.selectedIndex))
      }
      instance.onFilterChange()
    } catch (error) {
      console.warn(`[${DISPLAY_NAME}] Could not pin "New workspace" in the selector:`, error)
    }
  }
}
