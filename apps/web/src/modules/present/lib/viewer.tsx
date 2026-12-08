/**
 * Entry point for the projection viewer bundle.
 *
 * Separate from `main.tsx` on purpose, and it should stay that way: this bundle
 * must not reach the reading app's stores, providers, plugin host, service
 * worker or icon font. It renders Scripture on a wall and does nothing else,
 * and every import added here is something the machine plugged into the
 * television has to download before a service can start.
 */

import { render } from 'preact';
import { ViewerApp } from './ViewerApp';
import { ScreenApp } from './ScreenApp';
// The Presenter's pre-live preview: renders a local state posted by the parent page.
// Both modules import only ViewerApp and types, so the bundle stays light.
import { LocalPreviewHost } from '../app/control/LocalPreviewHost';
import { isLocalPreviewSearch } from '../app/control/localPreviewProtocol';
import './viewer.css';

const root = document.getElementById('present-viewer');

/** `/present/screen` is the pairing page (set up first, linked later); everything else is a plain viewer. */
function isScreenPath(pathname: string): boolean {
  return /\/present\/screen\/?$/.test(pathname);
}

if (root) {
  render(
    isLocalPreviewSearch(window.location.search)
      ? <LocalPreviewHost />
      : isScreenPath(window.location.pathname) ? <ScreenApp /> : <ViewerApp />,
    root,
  );
}
