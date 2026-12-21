// The agent's answer as HTML. Its text is not trusted: raw HTML in it is shown as text, and a
// link goes nowhere but a web page.

import { Marked } from 'marked';

const safe = (text: string) =>
  text.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!,
  );

const marked = new Marked({
  gfm: true,
  breaks: false,
  renderer: {
    html: ({ text }) => safe(text),
    link({ href, tokens }) {
      const label = this.parser.parseInline(tokens);
      return /^https?:\/\//i.test(href) ? `<a href="${safe(href)}">${label}</a>` : label;
    },
    // An image in an answer is a link to somewhere the app did not choose: show its words.
    image: ({ text }) => safe(text),
  },
});

export const render = (text: string): string => marked.parse(text, { async: false });
