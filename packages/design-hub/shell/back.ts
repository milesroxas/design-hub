// The sidebar's way back from a project, named for the page it lands on.
// Under a base, that is the client's hub, its Projects: the host's root for a
// build, where the base is one project slug, and one level up in dev, where
// the base is below /_clients/<client>/. In dev at the root there is no hub
// above, so the way is to the dev studio, its Clients.
const HUB = import.meta.env.DEV ? import.meta.env.BASE_URL.replace(/[^/]+\/$/, '') : '/';

export const BACK =
  import.meta.env.BASE_URL !== '/'
    ? { href: HUB, label: 'Projects' }
    : import.meta.env.DEV
      ? { href: '/_studio/', label: 'Clients' }
      : undefined;
