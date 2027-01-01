import { describe, expect, it } from "vitest";
import { createBackStack } from "./backStack";

const tick = () => new Promise((r) => setTimeout(r, 0));

/** A History with real entry semantics: back() is asynchronous and fires popstate. */
function fakeWindow() {
  const entries = [{ state: { idx: 0, key: "home" } as Record<string, unknown>, url: "/" }];
  let at = 0;
  const listeners: Array<() => void> = [];
  const fire = () => listeners.forEach((l) => l());
  const win = {
    history: {
      get state() {
        return entries[at]!.state;
      },
      pushState(state: Record<string, unknown>, _: string, url?: string) {
        entries.splice(++at, entries.length, { state, url: url ?? entries[at - 1]!.url });
      },
      replaceState(state: Record<string, unknown>, _: string, url?: string) {
        entries[at] = { state, url: url ?? entries[at]!.url };
      },
      back() {
        setTimeout(() => {
          at--;
          fire();
        }, 0);
      },
    },
    location: {
      get href() {
        return entries[at]!.url;
      },
      get pathname() {
        return entries[at]!.url.split("?")[0]!;
      },
    },
    addEventListener: (_: "popstate", l: () => void) => void listeners.push(l),
    dispatchEvent: () => (fire(), true),
  };
  win.history.pushState({ idx: 1, key: "ledger" }, "", "/l/1");
  const urls = () => entries.slice(0, at + 1).map((e) => e.url);
  return { win, urls, press: async () => (win.history.back(), await tick(), await tick()) };
}

function setup() {
  const fake = fakeWindow();
  const stack = createBackStack(fake.win as never, () => ({}) as Event);
  return { ...fake, stack };
}

describe("backStack", () => {
  it("adds one same-URL entry, keeping the router's state keys, even when added twice", async () => {
    const { stack, win, urls } = setup();
    stack.add(() => {})(); // StrictMode: effect, cleanup, effect
    stack.add(() => {});
    await tick();
    expect(urls()).toEqual(["/", "/l/1", "/l/1"]);
    expect(win.history.state).toEqual({ idx: 1, key: "ledger", sheet: true });
  });

  it("closes the layer on Back and stays on the page", async () => {
    const { stack, urls, press } = setup();
    let closed = 0;
    const release = stack.add(() => {
      closed++;
      release();
    });
    await tick();
    await press();
    expect(closed).toBe(1);
    expect(urls()).toEqual(["/", "/l/1"]);
  });

  it("consumes the entry when closed another way", async () => {
    const { stack, urls } = setup();
    const release = stack.add(() => {});
    await tick();
    release();
    await tick();
    await tick();
    expect(urls()).toEqual(["/", "/l/1"]);
  });

  it("closes only the top layer, then the one underneath", async () => {
    const { stack, urls, press } = setup();
    const closed: string[] = [];
    const layer = (name: string) => {
      const release: () => void = stack.add(() => {
        closed.push(name);
        release();
      });
    };
    layer("sheet");
    layer("dialog");
    await tick();
    await press();
    expect(closed).toEqual(["dialog"]);
    await press();
    expect(closed).toEqual(["dialog", "sheet"]);
    expect(urls()).toEqual(["/", "/l/1"]);
  });

  it("lets a navigation take the entry over, and never undoes it", async () => {
    const { stack, win, urls } = setup();
    const release = stack.add(() => {});
    await tick();
    win.history.pushState({ idx: 2, key: "edit" }, "", "/l/1/edit");
    release();
    await tick();
    await tick();
    expect(urls()).toEqual(["/", "/l/1", "/l/1/edit"]);
  });

  it("carries a URL replaced while open down to the page's entry", async () => {
    const { stack, win, urls } = setup();
    const release = stack.add(() => {});
    await tick();
    win.history.replaceState({ idx: 1, key: "f" }, "", "/l/1?sort=oldest");
    release();
    await tick();
    await tick();
    expect(urls()).toEqual(["/", "/l/1?sort=oldest"]);
  });
});
