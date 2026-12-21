export interface PingoDesktopState {
  expanded: boolean
  muted: boolean
  shortcut: string
  shortcutActive: boolean
}

export interface PingoShortcutResult extends PingoDesktopState {
  ok: boolean
  error?: string
}

declare global {
  interface Window {
    pingo?: {
      getState(): Promise<PingoDesktopState>
      setExpanded(expanded: boolean): Promise<PingoDesktopState>
      setMuted(muted: boolean): Promise<PingoDesktopState>
      setShortcut(shortcut: string): Promise<PingoShortcutResult>
      moveBy(dx: number, dy: number): Promise<void>
      resetPosition(): Promise<void>
      onStateChange(listener: (state: PingoDesktopState) => void): () => void
    }
  }
}
