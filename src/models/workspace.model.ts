// Tabby profile interfaces
export interface TabbyProfileOptions {
  command?: string
  args?: string[]
  /** Args Tabby appends when the shell starts without a usable cwd (WSL: `--cd ~`). */
  homeDirArgs?: string[]
  cwd?: string
  env?: Record<string, string>
  restoreFromPTYID?: boolean
  width?: number | null
  height?: number | null
  pauseAfterExit?: boolean
  runAsAdministrator?: boolean
}

export interface TabbyProfile {
  id: string
  type: string
  name: string
  group?: string
  icon?: string
  color?: string
  options?: TabbyProfileOptions
  isBuiltin?: boolean
  isTemplate?: boolean
  weight?: number
  disableDynamicTitle?: boolean
  terminalColorScheme?: string | null
  behaviorOnSessionEnd?: string
}

export interface TabbyRecoveryToken {
  type: string
  orientation?: 'h' | 'v'
  ratios?: number[]
  children?: TabbyRecoveryToken[]
  profile?: Partial<TabbyProfile>
  savedState?: boolean
  tabTitle?: string
  tabCustomTitle?: string
  disableDynamicTitle?: boolean
  cwd?: string
  // Allow custom properties (matches Tabby's RecoveryToken interface)
  [key: string]: any
}

export interface TabbySplitLayoutProfile {
  id: string
  type: 'split-layout'
  name: string
  group: string
  icon?: string
  color?: string
  isBuiltin: boolean
  options: {
    recoveryToken: TabbyRecoveryToken
  }
}

// Workspace interfaces
export interface WorkspacePane {
  id: string
  name?: string
  profileId: string
  cwd?: string
  startupCommand?: string
  /** Legacy (before views): switched off. Moved into the default view by normalizeWorkspace. */
  hidden?: boolean
  /** Background of the pane label (CSS colour, e.g. #3b82f6); none = Tabby's default. */
  color?: string
}

/** Black or white, whichever reads better on the given #rrggbb background. */
export function readableTextColor(background: string): string {
  const hex = background.replace('#', '')
  if (!/^[0-9a-f]{6}$/i.test(hex)) return '#fff'
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4))
  const luminance = 0.2126 * r + 0.7152 * g + 0.0722 * b
  return luminance > 0.4 ? '#000' : '#fff'
}

/** A named selection of panes: its switched-on panes are shown in a grid. */
export interface WorkspaceView {
  id: string
  name: string
  /** Panes switched off in this view (still running, reachable by focus view). */
  hidden?: string[]
}

export interface Workspace {
  id: string
  name: string
  icon?: string
  color?: string
  /** All panes, in sidebar and grid order. */
  panes: WorkspacePane[]
  /** Views; each decides which panes it shows. At least one (normalizeWorkspace). */
  views: WorkspaceView[]
  /** The selected view; none or unknown = the first. */
  activeViewId?: string
  /** Smallest pane size in px; decides how many panes fit and how many stack in a column. */
  minPaneWidth?: number
  minPaneHeight?: number
  /** Most panes side by side in "View all"; more wrap into rows. None = DEFAULT_MAX_COLUMNS. */
  maxColumns?: number
  launchOnStartup?: boolean
  /** Project folder for "Open in VS Code"; none = the first pane folder. */
  folder?: string
}

/** Most panes side by side in "View all" before wrapping into another row. */
export const DEFAULT_MAX_COLUMNS = 2
export const DEFAULT_MIN_PANE_WIDTH = 600
export const DEFAULT_MIN_PANE_HEIGHT = 260

/** Tree used internally to build Tabby's split layout. */
export interface LayoutPaneRef {
  paneId: string
}

export interface LayoutSplit {
  orientation: 'horizontal' | 'vertical'
  ratios: number[]
  children: (LayoutPaneRef | LayoutSplit)[]
}

export function isLayoutSplit(node: LayoutPaneRef | LayoutSplit): node is LayoutSplit {
  return 'children' in node
}

/** Pane ids of a layout tree in reading order. */
export function layoutPaneIds(split: LayoutSplit): string[] {
  return split.children.flatMap((c) => isLayoutSplit(c) ? layoutPaneIds(c) : [c.paneId])
}

/**
 * Grid plan: how many panes go in each column (left to right).
 * Panes keep as much height as possible: they go side by side first, up to `maxColumns`
 * columns (and as many as the minimum width allows); only then are panes stacked inside
 * a column. Columns are filled evenly, fuller columns on the left, so the columns on the
 * right keep the taller panes. Fits as many of `count` panes as the minimum size allows.
 * Examples (min 600x260, area 1900x1000, maxColumns 2): 2 panes -> [1, 1];
 * 3 -> [2, 1] (left column split, right pane full height); 4 -> [2, 2]; 5 -> [3, 2].
 * With maxColumns 3: 3 -> [1, 1, 1]; 5 -> [2, 2, 1].
 * In 1200x700 (2 columns, 2 panes per column fit) 8 panes -> [2, 2]: only the first 4 are shown.
 */
export function planGrid(
  count: number, width: number, height: number, minWidth: number, minHeight: number,
  maxColumns: number = DEFAULT_MAX_COLUMNS
): number[] {
  if (count <= 0) return []
  const fitCols = Math.max(1, Math.floor(width / Math.max(1, minWidth)))
  const maxPerColumn = Math.max(1, Math.floor(height / Math.max(1, minHeight)))
  const cols = Math.max(1, Math.min(fitCols, Math.floor(maxColumns) || 1, count))
  const shown = Math.min(count, cols * maxPerColumn)
  const base = Math.floor(shown / cols)
  const extra = shown % cols
  return Array.from({ length: cols }, (_, i) => base + (i < extra ? 1 : 0))
}

/**
 * Layout tree for panes arranged by a grid plan: columns side by side, the panes of a
 * column stacked. Panes go in reading order: row by row, each row left to right across
 * the columns that have a pane at that row. [2, 1] -> 1 2 / 3; [2, 2] -> 1 2 / 3 4.
 */
export function gridTree(paneIds: string[], columns: number[]): LayoutSplit {
  const cells: string[][] = columns.map(() => [])
  let next = 0
  const rows = Math.max(0, ...columns)
  for (let row = 0; row < rows; row++) {
    columns.forEach((n, col) => {
      if (row < n && next < paneIds.length) cells[col].push(paneIds[next++])
    })
  }
  const columnNodes = cells.filter((ids) => ids.length).map((ids): LayoutPaneRef | LayoutSplit => {
    return ids.length === 1
      ? { paneId: ids[0] }
      : { orientation: 'vertical', ratios: ids.map(() => 1 / ids.length), children: ids.map((paneId) => ({ paneId })) }
  })
  if (columnNodes.length === 1 && isLayoutSplit(columnNodes[0])) return columnNodes[0]
  return { orientation: 'horizontal', ratios: columnNodes.map(() => 1 / columnNodes.length), children: columnNodes }
}

/** Makes sure a stored workspace has a pane list and at least one view (e.g. one edited by hand in config.yaml, or saved before views existed). */
export function normalizeWorkspace(workspace: Workspace): Workspace {
  if (!Array.isArray(workspace.panes)) {
    workspace.panes = []
  }
  // Hand-edited: stray empty entries
  workspace.panes = workspace.panes.filter((p) => p && typeof p === 'object')
  if (Array.isArray(workspace.views)) {
    workspace.views = workspace.views.filter((v) => v && typeof v === 'object')
    for (const view of workspace.views) {
      // Hand-edited: a single id instead of a list
      const hidden: unknown = view.hidden
      if (typeof hidden === 'string') view.hidden = [hidden]
      else if (hidden !== undefined && !Array.isArray(hidden)) delete view.hidden
    }
  }
  if (Array.isArray(workspace.views) && workspace.views.length) {
    // Old per-pane switches next to existing views (e.g. a merged config): into the first view
    const legacy = workspace.panes.filter((p) => p.hidden).map((p) => p.id)
    const first = workspace.views[0]
    if (legacy.length) {
      const hidden = Array.isArray(first.hidden) ? first.hidden : []
      first.hidden = [...hidden, ...legacy.filter((id) => !hidden.includes(id))]
    }
  }
  if (!Array.isArray(workspace.views) || !workspace.views.length) {
    // Before views: one view, switched off by the panes' own `hidden` flag
    const hidden = workspace.panes.filter((p) => p.hidden).map((p) => p.id)
    // A stable id (from the workspace's), so an unsaved migration gives the same view every time
    workspace.views = [{ id: `${workspace.id}-default`, name: 'Default', ...(hidden.length ? { hidden } : {}) }]
  }
  for (const pane of workspace.panes) {
    if ('hidden' in pane) delete pane.hidden
  }
  return workspace
}

/** The selected view of a workspace (the first if none is selected). */
export function activeView(workspace: Workspace): WorkspaceView {
  return workspace.views.find((v) => v.id === workspace.activeViewId) ?? workspace.views[0]
}

/** Whether a pane is switched on in a view. */
export function isPaneOn(view: WorkspaceView, paneId: string): boolean {
  return !view.hidden?.includes(paneId)
}

/** Switches a pane on or off in a view (the config file never gets an empty list). */
export function setPaneOn(view: WorkspaceView, paneId: string, on: boolean): void {
  const hidden = (view.hidden ?? []).filter((id) => id !== paneId)
  if (!on) hidden.push(paneId)
  if (hidden.length) view.hidden = hidden
  else delete view.hidden
}

/** A view with every pane switched on. */
export function createDefaultView(name: string = 'Default'): WorkspaceView {
  return { id: generateUUID(), name }
}

/**
 * Hidden marker that identifies a workspace pane at runtime.
 * Stored in the pane's profile `group` field: Tabby keeps that field on the tab
 * (including after app restart recovery) and never shows it on a running tab.
 * An unknown group id makes Tabby skip group defaults, nothing else.
 */
export const PANE_MARKER_PREFIX = 'paneworks:'

/** Environment variable with "<workspace id>/<pane id>", set in every local pane's shell. */
export const PANE_ENV = 'PANEWORKS_PANE'

export function makePaneMarker(workspaceId: string, paneId: string): string {
  return `${PANE_MARKER_PREFIX}${workspaceId}:${paneId}`
}

export function parsePaneMarker(group: unknown): { workspaceId: string, paneId: string } | null {
  if (typeof group !== 'string' || !group.startsWith(PANE_MARKER_PREFIX)) {
    return null
  }
  const [workspaceId, paneId] = group.slice(PANE_MARKER_PREFIX.length).split(':')
  return workspaceId && paneId ? { workspaceId, paneId } : null
}

/**
 * Text of a pane label: the program's title, prefixed by the pane name when one is set.
 * Examples: ('C1', 'Claude Code') -> 'C1 · Claude Code'; ('', 'Claude Code') -> 'Claude Code'.
 */
/** Removes prefixes programs put in their title that only add noise (e.g. opencode's "OC | "). */
export function cleanProgramTitle(title: string | undefined): string {
  return (title ?? '').replace(/^\s*OC\s*\|\s*/i, '').trim()
}

export function formatPaneLabel(paneName: string | undefined, programTitle: string | undefined): string {
  const name = (paneName ?? '').trim()
  const title = cleanProgramTitle(programTitle)
  if (!name) return title
  if (!title || title === name || title.startsWith(`${name} · `)) return name
  return `${name} · ${title}`
}

/** Finds a pane of a workspace by id. */
export function findPane(workspace: Workspace, paneId: string): WorkspacePane | undefined {
  return workspace.panes.find((p) => p.id === paneId)
}

/**
 * Creates a new pane with default configuration.
 * @returns A new WorkspacePane with generated UUID and empty settings
 */
export function createDefaultPane(): WorkspacePane {
  return {
    id: generateUUID(),
    profileId: '',
    cwd: '',
    startupCommand: '',
  }
}

// Color palette for workspaces
const WORKSPACE_COLORS = [
  '#3b82f6', // blue
  '#10b981', // emerald
  '#f59e0b', // amber
  '#ef4444', // red
  '#8b5cf6', // violet
  '#ec4899', // pink
  '#06b6d4', // cyan
  '#f97316', // orange
]

// Icon list for workspaces
const WORKSPACE_ICONS = [
  'columns', 'terminal', 'code', 'folder', 'home', 'briefcase',
  'cog', 'database', 'server', 'cloud', 'rocket', 'flask',
  'bug', 'wrench', 'cube', 'layer-group', 'sitemap', 'project-diagram'
]

/** Returns a random color from the workspace color palette. */
export function getRandomColor(): string {
  return WORKSPACE_COLORS[Math.floor(Math.random() * WORKSPACE_COLORS.length)]
}

/** Returns a random icon from the workspace icon set. */
export function getRandomIcon(): string {
  return WORKSPACE_ICONS[Math.floor(Math.random() * WORKSPACE_ICONS.length)]
}

/**
 * Creates a new workspace with default configuration.
 * @param name - Display name for the workspace (optional)
 * @returns A new Workspace with generated UUID, random icon/color and two panes
 */
export function createDefaultWorkspace(name: string = ''): Workspace {
  return {
    id: generateUUID(),
    name,
    icon: getRandomIcon(),
    panes: [createDefaultPane(), createDefaultPane()],
    views: [createDefaultView()],
    launchOnStartup: false,
  }
}

/** Generates a random UUID v4 string. */
export function generateUUID(): string {
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = (Math.random() * 16) | 0
    const v = c === 'x' ? r : (r & 0x3) | 0x8
    return v.toString(16)
  })
}

/**
 * Creates a deep clone of an object, preserving type information.
 * More efficient than JSON.parse(JSON.stringify()) for simple objects.
 * @param obj - The object to clone
 * @returns A deep copy of the object
 */
export function deepClone<T>(obj: T): T {
  if (obj === null || typeof obj !== 'object') {
    return obj
  }
  if (Array.isArray(obj)) {
    return obj.map(item => deepClone(item)) as T
  }
  const cloned = {} as T
  for (const key in obj) {
    if (Object.prototype.hasOwnProperty.call(obj, key)) {
      cloned[key] = deepClone(obj[key])
    }
  }
  return cloned
}
