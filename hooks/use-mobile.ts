import * as React from "react"

const DESKTOP_QUERY = "(min-width: 48rem)"

export function matchesMobileViewport() {
  return !window.matchMedia(DESKTOP_QUERY).matches
}

function subscribeToViewport(onChange: () => void) {
  const query = window.matchMedia(DESKTOP_QUERY)
  query.addEventListener("change", onChange)
  return () => query.removeEventListener("change", onChange)
}

export function useIsMobile() {
  return React.useSyncExternalStore(subscribeToViewport, matchesMobileViewport, () => false)
}
