/**
 * The projection viewer: what the congregation sees.
 *
 * Everything here follows one rule, which is worth stating before the code:
 * **nothing but the presenter changes what is on this screen.** Not a dropped
 * connection, not a failed fetch, not a slow server. Those are all handled by
 * leaving the wall exactly as it was. The only things that clear the screen are
 * a new item, a blank, and the end of the session.
 */

import { refBookName } from './bookName';
import { useEffect, useLayoutEffect, useMemo, useRef } from 'preact/hooks';
import type { HighlightRange, PresentState, PresentTheme } from './protocol';
import { displayedState, usePresentStream, type PresentConnection } from './usePresentStream';
import { selectedVerses, usePassageState, type ChapterVerse, type Passage, type UnavailablePassage } from './usePassage';
import { useHymn } from './useHymn';
import type { HymnDetail } from './hymns';
import { fontScaleForStep, prefersReducedMotion, shrinkToFit, shrinkToFitWidth } from './typography';
import {
  effectiveDisplay, itemTransitionKey, MAX_OVERSCAN, useFullscreen, useHoverMenu, useItemTransitionFlash,
  useLocalOverride, useOverscan, useSetupKeys, useWakeLock,
} from './viewerChrome';
import { ScreenMenu } from './ScreenMenu';
import { tokenizeVerse } from './tokenize';
import { highlightSpansForVerse, spanContaining, sweepStep } from './highlight';
import { typedWatchAddress } from './controlLink';
import { createPostMessageSink, forwardUnhandledKeys, type IntentSink } from './intentSink';
import { usePointerIntents } from './interaction/usePointerIntents';
import type { WordAddress } from './interaction/words';
import { API_BASE } from '../../../utils/apiUrl';

/**
 * "Psalms 23" reads wrong for a single chapter; it is "Psalm 23". Book names
 * come from the server (English) and no singular form exists in the codebase,
 * so this only maps the exact English "Psalms". Other names/languages are left
 * unchanged.
 */
export function passageHeading(bookName: string, chapter: number): string {
  return `${refBookName(bookName)} ${chapter}`;
}

/** Shown in the presenter's preview when a chapter cannot be loaded. */
export function passageUnavailableMessage(module: string): string {
  return `This passage is not available in ${module}.`;
}

/** The join code is the last path segment of `/present/v/<code>`. */
export function joinCodeFromLocation(pathname: string): string {
  const match = /\/present\/v\/([^/?#]+)/.exec(pathname);
  return match ? decodeURIComponent(match[1]) : '';
}

export interface ViewerAppProps {
  /**
   * Where pointer intents go. Supplying one turns the interactive layer on
   * (double-click to highlight, click to remove, click a neighbouring verse to
   * move there); the solo viewer passes its local reducer here. Without one,
   * `?interactive=1` turns it on with a sink that posts to the embedding page
   * -- the presenter's preview. Neither: a plain wall, exactly as before.
   */
  intentSink?: IntentSink;
  /**
   * State supplied directly instead of from a session stream -- the solo
   * viewer's local reducer. When this prop is present (even as null) no
   * stream is opened; null shows the lobby.
   */
  localState?: PresentState | null;
  /** Follow this join code instead of reading it from the path (the pairing screen page). */
  joinCode?: string;
  /** Shows "Unlink this screen" in the screen menu. */
  onUnlink?(): void;
  /** Called once when the followed session has ended (the closed screen is showing). */
  onClosed?(): void;
}

/** Whether this page was asked for the interactive layer (`?interactive=1`). */
export function isInteractiveSearch(search: string): boolean {
  return new URLSearchParams(search).get('interactive') === '1';
}

/** Visually hidden, still read by screen readers (the viewer page does not load the app's utility classes). */
const SR_ONLY = {
  position: 'absolute', width: '1px', height: '1px', margin: '-1px', padding: '0',
  overflow: 'hidden', clip: 'rect(0 0 0 0)', whiteSpace: 'nowrap', border: '0',
} as unknown as preact.JSX.CSSProperties;

export function ViewerApp(props: ViewerAppProps = {}): preact.JSX.Element {
  const isLocal = props.localState !== undefined;
  const joinCode = useMemo(() => (isLocal ? '' : props.joinCode ?? joinCodeFromLocation(window.location.pathname)), [isLocal, props.joinCode]);
  /**
   * The same page, rendered small inside the controller as a preview.
   *
   * It is the real viewer in an iframe rather than a second renderer, so the
   * preview cannot drift from the wall -- and an iframe specifically, because
   * the typography is sized in viewport units. A preview drawn inside a pane
   * would measure the browser window and lie about what fits on a television,
   * which is the one thing a preview must not do.
   *
   * What it must *not* do is behave like a screen in a room: no wake lock, no
   * fullscreen offer, no keyboard of its own, and not counted as a viewer.
   */
  const isPreview = useMemo(
    () => new URLSearchParams(window.location.search).get('preview') === '1', [],
  );
  const streamed = usePresentStream(joinCode, isPreview);
  const connection: PresentConnection = isLocal
    ? (props.localState ? { status: 'live', state: props.localState } : { status: 'connecting' })
    : streamed;
  const state = displayedState(connection);

  const closed = connection.status === 'closed';
  const onClosed = props.onClosed;
  useEffect(() => {
    if (closed) onClosed?.();
  }, [closed]); // eslint-disable-line react-hooks/exhaustive-deps -- fire on the transition only

  // Decided once: a sink that changed identity on every render would
  // re-register the pointer layer's key handler each time.
  const frameSink = useMemo(
    () => (isInteractiveSearch(window.location.search) ? createPostMessageSink() ?? undefined : undefined), [],
  );
  const sink = props.intentSink ?? frameSink;

  // In the presenter's preview, a click gives this frame the keyboard; hand
  // back every key the pointer layer does not use, so the presenter's own
  // shortcuts (clicker, arrows, `.`) keep working. See `ViewerKeyMessage`.
  const forwardKeys = !props.intentSink && frameSink !== undefined;
  useEffect(() => (forwardKeys ? forwardUnhandledKeys(window.parent) : undefined), [forwardKeys]);

  const { passage, unavailable } = usePassageState(state?.live ?? null);
  const hymn = useHymn(state?.live ?? null);

  const { overscan, adjust } = useOverscan();
  const { isFullscreen, toggle } = useFullscreen();
  useWakeLock(!isPreview && connection.status !== 'closed');
  useSetupKeys(useMemo(
    () => (isPreview ? null : { toggleFullscreen: toggle, adjustOverscan: adjust }),
    [isPreview, toggle, adjust],
  ));

  // This screen's own theme and size, when it has chosen to differ from the
  // presenter's -- see `ScreenMenu.tsx`. Never sent anywhere: the presenter
  // and every other screen keep seeing what `state.display` actually says.
  const override = useLocalOverride();
  const display = effectiveDisplay(
    state?.display ?? { theme: 'light', fontStep: 5 },
    { theme: override.theme ?? undefined, fontStep: override.fontStep ?? undefined },
  );

  useEffect(() => {
    document.documentElement.setAttribute('data-present-theme', display.theme);
  }, [display.theme]);

  const style = {
    '--present-font-vh': `${fontScaleForStep(display.fontStep)}`,
    '--present-overscan': `${overscan}%`,
  } as unknown as preact.JSX.CSSProperties;

  // The hover menu is a screen's own affordance, not a mirror's: it never
  // appears in the controller's preview, and there is nothing to adjust the
  // display of before anything is on the wall.
  // A linked screen (`ScreenApp`) offers the menu in its lobby too, so it can be unlinked
  // before anything is shown.
  const menuMode = useHoverMenu(isPreview || (!state?.live && !props.onUnlink));

  // The old viewer's fade between passages, reproduced as a brief cross-fade
  // whenever the live item itself changes (not on `next`/`previous`).
  const blanked = Boolean(state?.display.blanked);
  const flashSeq = useItemTransitionFlash(itemTransitionKey(state?.live ?? null));

  return (
    <div class={`pv-root${sink ? ' pv-root--interactive' : ''}`} style={style}>
      {/* Hidden from assistive technology while blanked (inert too, except in the interactive preview, whose pointer layer still works). */}
      <div class="pv-safe" aria-hidden={blanked ? 'true' : undefined} inert={(blanked && !sink) || undefined}>
        {renderBody(connection, state, passage, hymn, joinCode,
          isPreview || isFullscreen, toggle, overscan, isPreview, display.theme, display.fontStep, sink, unavailable)}
      </div>
      {/*
        The blanking curtain is a sibling of the content, not a swap for it.
        Unblanking has to bring back exactly what was there -- including the
        scroll position -- and the cheapest way to guarantee that is never to
        unmount it.
      */}
      <div class={`pv-curtain${blanked ? ' pv-curtain--on' : ''}`} aria-hidden="true" />
      {/* The curtain is only paint: tell assistive technology the content is hidden too. */}
      <div role="status" style={SR_ONLY}>{blanked ? 'Screen is blank' : ''}</div>
      {flashSeq > 0 && <div key={flashSeq} class="pv-curtain-flash" aria-hidden="true" />}
      {isPreview ? null : (
        <ScreenMenu
          mode={menuMode}
          theme={display.theme}
          fontStep={display.fontStep}
          hasOverride={override.hasOverride}
          onSetTheme={override.setTheme}
          onSetFontStep={override.setFontStep}
          onClearOverride={override.clear}
          overscan={overscan}
          onAdjustOverscan={adjust}
          isFullscreen={isFullscreen}
          onToggleFullscreen={toggle}
          joinCode={joinCode}
          onUnlink={props.onUnlink}
        />
      )}
    </div>
  );
}

function renderBody(
  connection: PresentConnection,
  state: PresentState | null,
  passage: Passage | null,
  hymn: HymnDetail | null,
  joinCode: string,
  isFullscreen: boolean,
  toggleFullscreen: () => void,
  overscan: number,
  isPreview: boolean,
  theme: PresentTheme,
  fontStep: number,
  sink: IntentSink | undefined,
  unavailable: UnavailablePassage | null,
): preact.JSX.Element {
  // A closed session takes the wall, even if something was on it. `closed` is
  // only ever sent because a presenter chose to end the session, or because
  // this viewer was refused at the door -- never because of a network problem,
  // which is handled by leaving the screen alone. Once a service is over,
  // leaving its last verse projected indefinitely helps nobody.
  if (connection.status === 'closed') {
    return <ClosedScreen reason={connection.reason} />;
  }
  if (!state?.live) {
    return (
      <Lobby
        joinCode={joinCode}
        isFullscreen={isFullscreen}
        onFullscreen={toggleFullscreen}
        overscan={overscan}
        isPreview={isPreview}
      />
    );
  }
  if (state.live.kind === 'hymn') {
    // No slide yet: the heading placeholder below, rather than an empty screen.
    if (hymn) return <HymnSlideView hymn={hymn} index={state.position.index} />;
    return <div class="pv-passage"><h1 class="pv-heading">&nbsp;</h1></div>;
  }
  if (state.live.kind === 'text') {
    return <TextSlide title={state.live.title} body={state.live.body} attribution={state.live.attribution} />;
  }
  if (state.live.kind === 'quote') {
    return <QuoteSlide text={state.live.text} attribution={state.live.attribution} />;
  }
  // Only the presenter's own preview is told; the public screen stays as it
  // is (heading only) so the room never sees an error.
  if (state.live.kind === 'passage' && unavailable && sink) {
    return (
      <div class="pv-passage">
        <h1 class="pv-heading">{passageHeading(unavailable.bookName, unavailable.chapter)}</h1>
        <p class="pv-unavailable">{passageUnavailableMessage(unavailable.module)}</p>
      </div>
    );
  }
  if (state.live.kind === 'passage' && passage) {
    return (
      <PassageView
        passage={passage}
        verses={passage.verses}
        anchor={state.position.index}
        fontStep={fontStep}
        highlights={state.position.highlights}
        theme={theme}
        sink={sink}
        range={selectedVerses(passage, state.live)}
      />
    );
  }
  // A passage whose text has not arrived yet: show the heading rather than an
  // empty screen, so the wall is never blank while the presenter waits.
  return <div class="pv-passage"><h1 class="pv-heading">&nbsp;</h1></div>;
}

// ---------------------------------------------------------------------------
// Passage
// ---------------------------------------------------------------------------

function PassageView(props: {
  passage: Passage;
  verses: ChapterVerse[];
  anchor: number;
  fontStep: number;
  highlights: HighlightRange[];
  theme: PresentTheme;
  /** The verses the item asks for; the rest of the chapter is shown only as dimmed context. */
  range: ChapterVerse[];
  /** Set only when interactive; see `usePointerIntents`. */
  sink?: IntentSink;
}): preact.JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null);
  const { handlers, draft } = usePointerIntents(scrollRef, props.sink, props.highlights, props.anchor);
  const anchorRef = useRef<HTMLParagraphElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const previousKey = useRef<string | null>(null);
  const previousAnchor = useRef<number | null>(null);
  // "Max visibility" reproduces the old LiveScreen layout: every verse at full
  // contrast. Dark and Light keep this app's own layout otherwise, but all
  // three now centre the current verse the same way -- see the `top`
  // calculation below.
  const isMax = props.theme === 'max';

  useLayoutEffect(() => {
    const scroller = scrollRef.current;
    const target = anchorRef.current;
    if (!scroller || !target) return;

    // Fit first, scroll second: shrinking a verse changes its height, and
    // scrolling to a position measured before that lands in the wrong place.
    shrinkToFit(target, scroller.clientHeight);

    // Jumping to a different passage should not animate a scroll through the
    // whole of the previous one, and neither should a change that leaves the
    // anchor verse exactly where it was -- a font-size adjustment, say, which
    // only needs the new size to take effect, not a scroll animated through
    // the gap between the old height and the new one. Only genuinely moving
    // to a different verse *within* the same passage (`next`/`previous`,
    // clicking another verse) earns the smooth scroll.
    const isNewPassage = previousKey.current !== props.passage.key;
    const isNewAnchor = previousAnchor.current !== props.anchor;
    previousKey.current = props.passage.key;
    previousAnchor.current = props.anchor;

    // Keep the current verse in the vertical middle of the screen, so context
    // before and after is visible when there is room -- the same positioning
    // in every theme now, including Max visibility, which is simply where the
    // old LiveScreen viewer always put it.
    const top = Math.max(target.offsetTop - scroller.offsetTop - (scroller.clientHeight - target.clientHeight) / 2, 0);

    scroller.scrollTo({
      top,
      behavior: (isNewPassage || !isNewAnchor || prefersReducedMotion()) ? 'auto' : 'smooth',
    });
  }, [props.passage.key, props.anchor, props.fontStep, props.verses]);

  // At least as large as the body text and bold (`.pv-heading`'s base rule),
  // shrinking only as far as needed to keep book + chapter on one line --
  // reusing `shrinkToFit`'s own binary search and floor via `shrinkToFitWidth`
  // rather than a second implementation. A name that still will not fit even
  // at that floor is allowed to wrap after all: shrinking exists to *avoid* a
  // line break, not to guarantee none at any cost.
  useLayoutEffect(() => {
    const heading = headingRef.current;
    if (!heading) return;
    heading.style.whiteSpace = 'nowrap';
    shrinkToFitWidth(heading, heading.clientWidth);
    if (heading.scrollWidth > heading.clientWidth) heading.style.whiteSpace = 'normal';
  }, [props.passage.bookName, props.passage.chapter, props.fontStep]);

  return (
    <div class={`pv-passage${isMax ? ' pv-passage--max' : ''}`}>
      {/*
        Book and chapter only. A reference with a verse in it changes on every
        advance, which turns a fixed heading into a flicker at the top of the
        screen -- and the congregation can see which verse is which from the
        numbers in the text.
      */}
      <h1 class="pv-heading" ref={headingRef}>{passageHeading(props.passage.bookName, props.passage.chapter)}</h1>
      <div class="pv-scroll" ref={scrollRef} {...(handlers ?? {})}>
        {props.verses.map(verse => (
          <p
            key={verse.verse_id}
            ref={verse.verse === props.anchor ? anchorRef : undefined}
            class={`pv-verse${verse.verse === props.anchor ? ' pv-verse--anchor' : ''}${props.range.some(r => r.verse === verse.verse) ? '' : ' pv-verse--outside'}`}
            // What the pointer layer reads a click back into: which verse (by
            // id, for highlight ranges) and its number (for `goTo`). Inert
            // attributes, so a plain wall renders exactly as before.
            data-verse-id={verse.verse_id}
            data-verse={verse.verse}
          >
            <span class="pv-versenum">{verse.verse}</span>
            <VerseText
              html={verse.text_html}
              verseId={verse.verse_id}
              highlights={props.highlights}
              draftIndex={draftIndexIn(draft, verse.verse_id)}
            />
          </p>
        ))}
        {/*
          Trailing space so the last verse can still be scrolled to the top of
          the screen. Without it the final verses of a chapter can never be the
          thing the congregation is looking at.
        */}
        <div class="pv-tail" aria-hidden="true" />
      </div>
    </div>
  );
}

/**
 * One verse, rendered word by word.
 *
 * Every word gets its own element even when nothing is highlighted, rather than
 * only the verses a highlight touches. Two reasons, and the second is the one
 * that decides it:
 *
 *  - Switching a verse between an `innerHTML` blob and word spans at the moment
 *    a highlight arrives risks a reflow, and a line of text shifting on a wall
 *    is exactly the kind of thing a congregation notices.
 *  - It is the same markup a controller needs in order to let someone *pick*
 *    words, so there is one rendering of a verse in this codebase rather than
 *    two that have to agree.
 *
 * The cost is real but small: a long chapter is a few thousand inline spans,
 * built once when the passage changes rather than on every advance.
 */
function draftIndexIn(draft: WordAddress | null, verseId: number): number | undefined {
  return draft && draft.verseId === verseId ? draft.index : undefined;
}

function VerseText(props: {
  html: string;
  verseId: number;
  highlights: HighlightRange[];
  /** The touch phrase's first word, when it is in this verse (interactive only). */
  draftIndex?: number;
}): preact.JSX.Element {
  // Tokenizing is pure and depends only on the text, so it survives every
  // highlight change and every scroll.
  const tokens = useMemo(() => tokenizeVerse(props.html), [props.html]);
  const spans = useMemo(
    () => highlightSpansForVerse(props.verseId, tokens.length, props.highlights),
    [props.verseId, tokens.length, props.highlights],
  );

  return (
    <span class="pv-text">
      {tokens.map((token, index) => {
        const step = sweepStep(index, spanContaining(index, spans));
        const classes = ['pv-w'];
        if (token.isChristWords) classes.push('pv-w--christ');
        if (token.isDivineName) classes.push('pv-w--divine');
        if (token.isItalic) classes.push('pv-w--supplied');
        if (step >= 0) classes.push('pv-w--hl');
        if (index === props.draftIndex) classes.push('pv-w--draft');

        return (
          <span
            // Keyed by position, not content: a verse has repeated words, and
            // the index *is* the identity here -- it is what the protocol
            // addresses.
            key={index}
            class={classes.join(' ')}
            data-word-index={index}
            style={step >= 0 ? { '--pv-sweep': String(step) } as unknown as preact.JSX.CSSProperties : undefined}
          >
            {token.displayText}
            {token.hasTrailingSpace ? ' ' : ''}
          </span>
        );
      })}
    </span>
  );
}

// ---------------------------------------------------------------------------
// Other item kinds
// ---------------------------------------------------------------------------

function TextSlide(props: { title?: string; body: string; attribution?: string }): preact.JSX.Element {
  const headingRef = useRef<HTMLHeadingElement>(null);

  // Same fit-then-fall-back-to-wrap treatment as the passage heading, and for
  // the same reason: a presenter's own title is free text and can be as long
  // as `PassageView`'s book-and-chapter heading, or longer.
  useLayoutEffect(() => {
    const heading = headingRef.current;
    if (!heading) return;
    heading.style.whiteSpace = 'nowrap';
    shrinkToFitWidth(heading, heading.clientWidth);
    if (heading.scrollWidth > heading.clientWidth) heading.style.whiteSpace = 'normal';
  }, [props.title]);

  return (
    <div class="pv-passage">
      {props.title ? <h1 class="pv-heading" ref={headingRef}>{props.title}</h1> : null}
      <div class="pv-scroll">
        {/*
          Rendered as text nodes, never as markup. This is the one thing on this
          screen that a presenter typed, and it is going in front of a room.
        */}
        {props.body.split(/\n{2,}/).map((para, i) => (
          <p class="pv-verse" key={i}>{para}</p>
        ))}
        {props.attribution ? <p class="pv-attribution">{props.attribution}</p> : null}
        <div class="pv-tail" aria-hidden="true" />
      </div>
    </div>
  );
}

/**
 * A quotation, set apart from a presenter's own words: centred, large,
 * bracketed in quotation marks the same way the old viewer's quote template
 * did, with the attribution set off below rather than run into the text.
 *
 * Shrinks to fit exactly like a long verse does: a presenter picks the size
 * that suits most quotes, and the rare long one shrinks itself rather than
 * overflowing the screen. Deliberately *not* auto-split into multiple slides
 * -- a presenter who wants that can make two quote slides themselves, which
 * is simpler and easier to reason about than the software guessing where to
 * break a quotation.
 */
function QuoteSlide(props: { text: string; attribution?: string }): preact.JSX.Element {
  const textRef = useRef<HTMLParagraphElement>(null);

  useLayoutEffect(() => {
    const el = textRef.current;
    if (el?.parentElement) shrinkToFit(el, el.parentElement.clientHeight);
  }, [props.text]);

  return (
    <div class="pv-quote">
      <p class="pv-quote-text" ref={textRef}>&ldquo;{props.text}&rdquo;</p>
      {props.attribution ? <p class="pv-quote-attribution">&mdash; {props.attribution}</p> : null}
    </div>
  );
}

/**
 * One slide of a hymn.
 *
 * Deliberately barer than the passage view. A congregation singing is reading
 * ahead of the words, not studying them, so there is no verse numbering, no
 * section label and no highlighting -- just the lines, centred, as large as
 * they will go.
 *
 * The attribution footer is rendered from the library's metadata rather than
 * typed by whoever prepared the service. That is what keeps the licensing story
 * honest without asking a presenter to think about it: the credit is correct
 * because it came from the file that had to declare itself public domain.
 */
function HymnSlideView(props: { hymn: HymnDetail; index: number }): preact.JSX.Element {
  const slide = props.hymn.slides[Math.max(0, Math.min(props.index, props.hymn.slides.length - 1))];
  const bodyRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    const el = bodyRef.current;
    // A hymn slide is packed to a character budget, not measured, so a long
    // stanza can still overflow a short screen. Shrinking is the same fallback
    // the passage view needs for Esther 8:9.
    if (el?.parentElement) shrinkToFit(el, el.parentElement.clientHeight);
  }, [props.hymn.id, props.index]);

  if (!slide) return <div class="pv-hymn" />;

  return (
    <div class="pv-hymn">
      <div class="pv-hymn-body" ref={bodyRef}>
        {slide.lines.map((line, index) => (
          <p class="pv-hymn-line" key={index}>{line}</p>
        ))}
      </div>
      <p class="pv-hymn-footer">
        <span class="pv-hymn-title">{props.hymn.title}</span>
        {props.hymn.attribution ? <span class="pv-hymn-credit">{props.hymn.attribution}</span> : null}
      </p>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Lobby and endings
// ---------------------------------------------------------------------------

function Lobby(props: {
  joinCode: string;
  isFullscreen: boolean;
  onFullscreen: () => void;
  overscan: number;
  isPreview: boolean;
}): preact.JSX.Element {
  return (
    <div class="pv-lobby">
      <p class="pv-lobby-label">Ready</p>
      {/*
        The code to scan, on the screen everyone in the room is already looking
        at. This is the better placement than the controller: nobody has to pass
        a phone around, and it costs the viewer bundle nothing because the
        server draws it.

        It encodes the viewer URL only, so sharing it onward conveys no
        privilege -- which is what makes "viewers can pass the code on" safe by
        construction rather than by policy. It leaves the screen the moment
        anything is presented.
      */}
      {props.joinCode ? (
        <>
          <img
            class="pv-lobby-qr"
            src={`${API_BASE}/api/present/j/${encodeURIComponent(props.joinCode)}/qr.svg`}
            alt=""
          />
          <p class="pv-lobby-code">{formatCode(props.joinCode)}</p>
        </>
      ) : (
        // Pre-live preview: there is no session yet, so no code to draw. A clear
        // placeholder rather than a broken image.
        <div class="pv-lobby-qr pv-lobby-qr--pending" role="img" aria-label="Join code appears when you go live">
          <span>Join code appears when you go live</span>
        </div>
      )}
      <p class="pv-lobby-hint">{props.isPreview ? 'Nothing on screen yet.' : 'Waiting for the presenter.'}</p>
      {/*
        For a phone with no working camera, or someone who would rather type
        than scan: a short address to key in by hand, plus the code already on
        screen above.
      */}
      <p class="pv-lobby-typed">Or type in {typedWatchAddress()}</p>
      {/*
        Fullscreen can only be entered from a real gesture, so the lobby has to
        offer something to click. This is the only control on the viewer, and it
        is gone the moment anything is being presented.
      */}
      {props.isFullscreen || props.isPreview ? null : (
        <button type="button" class="pv-lobby-button" onClick={props.onFullscreen}>
          Enter fullscreen
        </button>
      )}
      {props.isPreview ? null : (
        <p class="pv-lobby-keys">
          F for fullscreen &middot; [ and ] adjust the margin
          {props.overscan > 0 ? ` (${props.overscan} of ${MAX_OVERSCAN})` : ''}
        </p>
      )}
    </div>
  );
}

function ClosedScreen(props: { reason: string }): preact.JSX.Element {
  const message = props.reason === 'locked'
    ? 'This session is not accepting new viewers.'
    : props.reason === 'full'
      ? 'This session is full.'
      : props.reason === 'unknown'
        ? 'Unknown or expired code. Check the code and try again.'
        : 'The session has ended.';
  return (
    <div class="pv-lobby">
      <p class="pv-lobby-hint">{message}</p>
    </div>
  );
}

/** Grouped in fours, because that is how someone reads it aloud to a room. */
function formatCode(code: string): string {
  return code.length === 8 ? `${code.slice(0, 4)} ${code.slice(4)}` : code;
}
