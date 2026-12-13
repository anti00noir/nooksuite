// Suite-level site metadata and shared links.
//
// `url` is the canonical origin used for canonical tags, the sitemap, and the
// release feed. Change it here when the site moves to a custom domain.

const repo = 'https://github.com/anti00noir/nooksuite';

export const site = {
  name: 'NookSuite',
  url: 'https://nooksuite-website.vercel.app',
  repo,
  releases: `${repo}/releases`,
  issues: `${repo}/issues`,
  license: 'MIT',
  licenseUrl: `${repo}/blob/master/LICENSE`,
  thirdParty: `${repo}/blob/master/THIRD-PARTY-NOTICES.md`,
  changelog: `${repo}/blob/master/CHANGELOG.md`,
  description:
    'A pair of local-first tools sharing one document library: NookBin for the files you send in the browser, and NookEdit for the edits you make before they leave your machine.',
  nav: [
    { label: 'NookBin', href: 'nookbin.html' },
    { label: 'NookEdit', href: 'nookedit.html' },
    { label: 'Engineering', href: 'engineering.html' },
    { label: 'Releases', href: 'releases.html' },
    { label: 'Privacy', href: 'privacy.html' },
  ],
  docs: {
    architecture: `${repo}/blob/master/docs/architecture.md`,
    deferredWork: `${repo}/blob/master/docs/deferred-work.md`,
    libraryFormat: `${repo}/blob/master/docs/library-format.md`,
    spikes: `${repo}/blob/master/docs/spikes/p0/README.md`,
    nookeditReadme: `${repo}/blob/master/tools/nookedit/desktop/README.md`,
    nookbinSource: `${repo}/tree/master/tools/nookbin/extension`,
    nookeditSource: `${repo}/tree/master/tools/nookedit/desktop`,
  },
  stack: [
    'Tauri 2',
    'React',
    'TypeScript',
    'Rust',
    'pdf.js',
    'pdf-lib',
    'CodeMirror 6',
    'Manifest V3',
    'fflate',
    'Mammoth',
  ],
};
