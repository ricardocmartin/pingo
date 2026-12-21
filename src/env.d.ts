export {}

declare global {
  interface Window {
    pingo?: {
      setExpanded(expanded: boolean): Promise<void>
    }
  }
}
