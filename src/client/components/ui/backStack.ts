// Browser Back closes the open overlay instead of leaving the page. All open
// layers share ONE history entry on top of the page: same URL, and the router's
// own history.state keys kept so it sees no navigation.
//
//  - Back pops the entry: the top layer closes (the entry is re-pushed if a
//    layer is still open underneath).
//  - Closing any other way consumes the entry with history.back().
//  - A navigation while the entry is on top takes it over (push becomes
//    replace), so nothing is left behind and no late back() can undo it.

type BackWindow = {
  history: Pick<History, "state" | "pushState" | "replaceState" | "back">;
  location: Pick<Location, "href" | "pathname">;
  addEventListener: (type: "popstate", listener: () => void) => void;
  dispatchEvent: (event: Event) => boolean;
};

export function createBackStack(win: BackWindow, popEvent: () => Event = () => new PopStateEvent("popstate")) {
  const layers: Array<() => void> = [];
  let onEntry = false; // our entry is the current one
  let leaving = false; // history.back() called, popstate not here yet
  let resyncing = false;
  // Where our entry is now. A replace while a sheet is open (filters, ?expense=)
  // changes it, and the entry underneath has to follow.
  let url = { href: "", pathname: "" };
  let push: History["pushState"] | undefined;
  let replace: History["replaceState"];

  const here = () => ({ href: win.location.href, pathname: win.location.pathname });

  function sync() {
    if (leaving) return;
    if (layers.length && !onEntry) {
      const state = win.history.state;
      // Already marked after a reload or Forward: reuse it, do not stack another.
      if (!state?.sheet) push!({ ...state, sheet: true }, "");
      onEntry = true;
      url = here();
    } else if (!layers.length && onEntry) {
      onEntry = false;
      leaving = true;
      win.history.back();
    }
  }

  function onPop() {
    if (resyncing || (!leaving && !onEntry)) return;
    const closedByBack = !leaving;
    leaving = onEntry = false;
    if (win.location.pathname === url.pathname && win.location.href !== url.href) {
      replace(win.history.state, "", url.href);
      resyncing = true;
      win.dispatchEvent(popEvent()); // let the router re-read the URL
      resyncing = false;
    }
    if (closedByBack) layers[layers.length - 1]?.();
    else sync(); // a layer may have opened while we were leaving
  }

  function install() {
    if (push) return;
    const { history } = win;
    push = history.pushState.bind(history);
    replace = history.replaceState.bind(history);
    history.pushState = (state, unused, to) => {
      if (!onEntry) return push!(state, unused, to);
      onEntry = false;
      replace(state, unused, to);
    };
    history.replaceState = (state, unused, to) => {
      replace(state, unused, to);
      if (!onEntry && !leaving) return;
      if (win.location.pathname !== url.pathname) {
        onEntry = false;
        return;
      }
      url = here();
      if (onEntry) replace({ ...win.history.state, sheet: true }, "");
    };
    win.addEventListener("popstate", onPop);
  }

  return {
    get size() {
      return layers.length;
    },
    /** Registers a layer; returns its release. Deferred, so one layer swapping
     *  for another (or StrictMode's double effect) keeps the same entry. */
    add(close: () => void) {
      install();
      layers.push(close);
      queueMicrotask(sync);
      return () => {
        layers.splice(layers.indexOf(close), 1);
        queueMicrotask(sync);
      };
    },
  };
}

export const backStack = typeof window === "undefined" ? undefined : createBackStack(window);
