/**
 * A browser for component tests: jsdom's window and document as globals,
 * before React or Testing Library is imported. Import this first.
 */
import { JSDOM } from "jsdom";

const dom = new JSDOM("<!doctype html><html><body></body></html>", { url: "http://localhost/admin/users", pretendToBeVisual: true });
const globals: Record<string, unknown> = {
  window: dom.window, document: dom.window.document, navigator: dom.window.navigator,
  HTMLElement: dom.window.HTMLElement, HTMLInputElement: dom.window.HTMLInputElement, Element: dom.window.Element, Node: dom.window.Node,
  Event: dom.window.Event, KeyboardEvent: dom.window.KeyboardEvent, MouseEvent: dom.window.MouseEvent, PointerEvent: dom.window.MouseEvent,
  getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
  requestAnimationFrame: (callback: FrameRequestCallback) => setTimeout(() => callback(Date.now()), 0),
  cancelAnimationFrame: (id: number) => clearTimeout(id),
  IS_REACT_ACT_ENVIRONMENT: true,
};
for (const [key, value] of Object.entries(globals)) Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
// Every other browser global Node lacks (MutationObserver, DOMRect, …), from jsdom's window. Event classes are
// replaced even where Node has its own: a jsdom element accepts only jsdom's events.
for (const key of Object.getOwnPropertyNames(dom.window)) {
  if (key.startsWith("_") || (key in globalThis && !/Event(Target)?$/.test(key))) continue;
  Object.defineProperty(globalThis, key, { value: (dom.window as unknown as Record<string, unknown>)[key], configurable: true, writable: true });
}
// Radix measures and observes; jsdom has neither.
class Observer { observe() {} unobserve() {} disconnect() {} }
Object.assign(dom.window, { ResizeObserver: Observer });
Object.defineProperty(globalThis, "ResizeObserver", { value: Observer, configurable: true });
dom.window.HTMLElement.prototype.scrollIntoView = () => {};
dom.window.HTMLElement.prototype.hasPointerCapture = () => false;
dom.window.HTMLElement.prototype.releasePointerCapture = () => {};
