import { useBeforeUnload, useBlocker } from "react-router-dom";

const MESSAGE = "You have unsaved changes. Leave without saving?";

/** Asks before leaving the page: in-app links and back/forward, and closing or reloading the tab. */
export function useUnsavedChangesWarning(dirty: boolean) {
  // Asked inside the blocker so the answer is known as soon as navigate() returns (see sign-out in Header)
  useBlocker(
    ({ currentLocation, nextLocation }) =>
      dirty && currentLocation.pathname !== nextLocation.pathname && !window.confirm(MESSAGE)
  );
  useBeforeUnload((event) => {
    if (dirty) event.preventDefault();
  });
}
