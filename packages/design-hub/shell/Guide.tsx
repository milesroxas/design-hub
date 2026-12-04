import { Icon } from '@kit/Icon';
import '@kit/ui/ui.css';
import { isClientView } from '@kit/prefs';
import { Suspense, use, useEffect, useState } from 'react';
import { featureTitle, guideHref } from '../core/feature';
import { BACK } from './back';
import type { Doc } from './doc';
import { type Hub, loadHub } from './hub';
import { AwayRail } from './Index';
import { Boundary, Notice } from './Notice';
import { featureEntry, guides } from './registry';
import { Sidebar } from './Sidebar';
import './guide.css';

const fmtDate = (iso: string) =>
  iso
    ? new Date(`${iso}T12:00:00`).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'long',
        year: 'numeric',
      })
    : '';

// One promise per guide, so a suspended render retries against the same load;
// a failed load leaves the cache, so the next render asks again.
const docs = new Map<string, Promise<Doc>>();
function docOf(feature: string) {
  let doc = docs.get(feature);
  if (!doc) {
    doc = guides.get(feature)!();
    docs.set(feature, doc);
    doc.catch(() => docs.delete(feature));
  }
  return doc;
}

// The index as this person sees it, once: who is signed in, for the sidebar's foot, and the prototype a
// walkthrough opens among the ones they may see. Null when the index does not load.
let hubLoad: Promise<Hub | null> | undefined;
const hubOnce = () => {
  hubLoad ??= loadHub(isClientView()).catch(() => null);
  return hubLoad;
};

// /guide/<feature>/ renders docs/sprints/<feature>/guide.md. /guide/ alone
// opens the only guide when there is one, and lists them otherwise.
export default function Guide({ feature }: { feature?: string }) {
  const key = feature ?? (guides.size === 1 ? guides.keys().next().value : undefined);
  if (!key || !guides.has(key))
    return feature ? (
      <Notice title={`No walkthrough for “${feature}”`} body="Add one at docs/sprints/<feature>/guide.md." />
    ) : (
      <GuideList />
    );
  return (
    <Boundary name={`The ${featureTitle(key)} walkthrough`}>
      <Suspense fallback={null}>
        <GuidePage feature={key} />
      </Suspense>
    </Boundary>
  );
}

function GuideList() {
  return (
    <main className="shell-notice">
      <h1>Walkthroughs</h1>
      {guides.size ? (
        <ul>
          {[...guides.keys()].map((f) => (
            <li key={f}>
              <a
                href={
                  import.meta.env.BASE_URL === '/' ? guideHref(f) : `${import.meta.env.BASE_URL}guide/${f}/`
                }
              >
                {featureTitle(f)}
              </a>
            </li>
          ))}
        </ul>
      ) : (
        <p>No walkthrough yet. Start one with pnpm new:guide &lt;feature&gt;.</p>
      )}
      <a href={import.meta.env.BASE_URL}>Milestones</a>
    </main>
  );
}

// The Markdown is the source; this page is how a reviewer without the repo reads it. It sits in the shell
// beside the sidebar: the bar holds the way back to Milestones and Open the prototype, and the read scrolls
// in the panel under it.
function GuidePage({ feature }: { feature: string }) {
  const { html, meta, title, toc } = use(docOf(feature));
  const hub = use(hubOnce());
  const prototype = hub ? featureEntry(hub.entries, feature) : undefined;
  const [current, setCurrent] = useState<string | null>(null);

  useEffect(() => {
    document.title = `${title} · Milestones`;
    if (location.hash)
      document.getElementById(location.hash.slice(1))?.scrollIntoView({ behavior: 'instant' });
  }, [title]);

  // The contents follow the reader: the last heading above the top third of
  // the viewport is the current one.
  useEffect(() => {
    const heads = Array.from(document.querySelectorAll<HTMLElement>('.doc-body :is(h2, h3)'));
    if (!heads.length) return;
    let frame = 0;
    const update = () => {
      frame = 0;
      const line = innerHeight / 3;
      let found: string | null = null;
      for (const h of heads) {
        if (h.getBoundingClientRect().top <= line) found = h.id;
        else break;
      }
      setCurrent(found);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    // Captured, so the panel's own scroll counts as well as the page's (under 1024px the page scrolls).
    document.addEventListener('scroll', onScroll, { passive: true, capture: true });
    addEventListener('resize', onScroll);
    return () => {
      document.removeEventListener('scroll', onScroll, { capture: true });
      removeEventListener('resize', onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  const index = import.meta.env.BASE_URL;
  return (
    <div className="index-frame">
      {hub ? (
        <AwayRail hub={hub} />
      ) : (
        <Sidebar
          back={BACK}
          label="Search"
          noSearch
          views={[{ key: 'milestones', label: 'Milestones', href: index, icon: 'target-04', current: true }]}
        />
      )}
      <main className="doc">
        <header className="shell-bar">
          <nav className="doc-trail" aria-label="Breadcrumb">
            <a href={index}>Milestones</a>
            <Icon name="chevron-right" size={16} />
            <span aria-current="page">{featureTitle(feature)}</span>
          </nav>
          {prototype ? (
            <a
              className="btn btn-primary btn-sm"
              href={`${index}${prototype.slug}/`}
              target="_blank"
              rel="noreferrer"
            >
              <span className="btn-label">Open the prototype</span>
              <Icon name="arrow-up-right" size={16} />
            </a>
          ) : null}
        </header>
        <div className="doc-scroll shell-scroll">
          <div className="doc-layout">
            <header className="doc-head">
              <p className="doc-kicker">
                Walkthrough · <time dateTime={meta.date}>{fmtDate(meta.date)}</time>
              </p>
              <h1 className="doc-title">{title}</h1>
            </header>
            <nav className="doc-toc" aria-label="Contents">
              <p className="doc-toc-label">On this page</p>
              <ol>
                {toc.map((h) => (
                  <li key={h.id} className={h.depth === 3 ? 'is-sub' : undefined}>
                    <a href={`#${h.id}`} aria-current={current === h.id ? 'location' : undefined}>
                      {h.text}
                    </a>
                  </li>
                ))}
              </ol>
            </nav>
            {/* biome-ignore lint/security/noDangerouslySetInnerHtml: compiled at build time from a Markdown file in this repo */}
            <article className="doc-body" dangerouslySetInnerHTML={{ __html: html }} />
          </div>
        </div>
      </main>
    </div>
  );
}
