// A frame as tall as its whole page, on the desktop app's canvas: what the page sizes by its
// window's height keeps the size it has in one window, or it would grow with the frame.
import { heldAt } from '../../core/window-units';

/** The window's height the page is held at, or null while it follows its frame. */
let height: number | null = null;
/** What each rule and each element's own style said before, and says now. */
const rules = new Map<CSSStyleDeclaration, { was: string; now: string }>();
const inline = new Map<CSSStyleDeclaration, Map<string, { was: string; now: string }>>();

function holdRules(list: CSSRuleList, at: number): void {
  for (const rule of list) {
    if (rule instanceof CSSImportRule) {
      if (rule.styleSheet) holdRules(rule.styleSheet.cssRules, at);
      continue;
    }
    const { style, cssRules } = rule as CSSStyleRule;
    if (style) {
      const was = style.cssText;
      const now = heldAt(was, at);
      if (now !== was) {
        style.cssText = now;
        // As the browser writes it, to tell later whether it is still what was set here.
        rules.set(style, { was, now: style.cssText });
      }
    }
    if (cssRules) holdRules(cssRules, at);
  }
}

/** Property by property: React writes an element's style that way, and may have changed one since. */
function holdInline(at: number): void {
  for (const { style } of document.querySelectorAll<HTMLElement>(
    '[style*="vh"], [style*="vb"], [style*="vm"]',
  )) {
    for (const prop of [...style]) {
      const was = style.getPropertyValue(prop);
      const now = heldAt(was, at);
      if (now === was) continue;
      style.setProperty(prop, now, style.getPropertyPriority(prop));
      const held = inline.get(style) ?? new Map();
      inline.set(style, held.set(prop, { was, now: style.getPropertyValue(prop) }));
    }
  }
}

function letGo(): void {
  for (const [style, { was, now }] of rules) if (style.cssText === now) style.cssText = was;
  for (const [style, held] of inline)
    for (const [prop, { was, now }] of held)
      if (style.getPropertyValue(prop) === now) style.setProperty(prop, was, style.getPropertyPriority(prop));
  rules.clear();
  inline.clear();
}

/** Holds what came since: a sheet that loaded or changed, an element that was drawn. */
export function holdNew(sheets = true): void {
  if (height === null) return;
  holdInline(height);
  if (!sheets) return;
  for (const sheet of document.styleSheets) {
    try {
      holdRules(sheet.cssRules, height);
    } catch {
      // Another origin's sheet, a font's as a rule: a script cannot read it.
    }
  }
}

/** Holds the page at a window `to` tall, or lets it follow its frame again. */
export function holdWindow(to: number | null): void {
  if (to === height) return;
  letGo();
  height = to;
  holdNew();
}

/** What an element's own style says, whatever is held over it. */
export function writtenIn(style: CSSStyleDeclaration, prop: string): string {
  const value = style.getPropertyValue(prop);
  const held = inline.get(style)?.get(prop);
  return held?.now === value ? held.was : value;
}
