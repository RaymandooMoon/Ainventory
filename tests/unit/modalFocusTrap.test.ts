import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MODAL_LAYER_PRIORITY,
  createModalKeydownController,
  focusInTopLayer,
  getFocusableElements,
  isFocusOutsideElements,
  resolveNewsletterFocusTarget,
  restoreFocusSafely,
  trapFocusInContainer,
  type FocusContainerLike,
  type FocusKeyEventLike,
  type FocusableElementLike,
} from '../../src/site/modalFocusTrap.ts';

interface FakeFocusable extends FocusableElementLike {
  readonly id: string;
  focusCount: number;
  readonly hidden?: boolean;
  readonly ariaHidden?: string;
  readonly display?: string;
  readonly visibility?: string;
  readonly omitFocus?: boolean;
}

function makeFocusable(
  id: string,
  opts: {
    hidden?: boolean;
    ariaHidden?: string;
    display?: string;
    visibility?: string;
    omitFocus?: boolean;
  } = {}
): FakeFocusable {
  const item: FakeFocusable = {
    id,
    focusCount: 0,
    hidden: opts.hidden,
    ariaHidden: opts.ariaHidden,
    display: opts.display,
    visibility: opts.visibility,
    omitFocus: opts.omitFocus,
    hasAttribute: (name: string) => name === 'hidden' && Boolean(opts.hidden),
    getAttribute: (name: string) => (name === 'aria-hidden' ? (opts.ariaHidden ?? null) : null),
    focus: opts.omitFocus
      ? undefined
      : () => {
          item.focusCount += 1;
        },
  };
  return item;
}

function makeContainer(
  items: ReadonlyArray<FocusableElementLike>,
  contained: ReadonlyArray<unknown> = items
): FocusContainerLike & { containerFocusCount: number } {
  const container: FocusContainerLike & { containerFocusCount: number } = {
    containerFocusCount: 0,
    focus: () => {
      container.containerFocusCount += 1;
    },
    contains: (node: Node | null) => node === (container as unknown as Node) || contained.includes(node),
    querySelectorAll: () => items,
  };
  return container;
}

function makeKeyEvent(key: string, shiftKey = false) {
  const state = {
    defaultPrevented: false,
    propagationStopped: false,
    immediateStopped: false,
  };
  const event: FocusKeyEventLike = {
    key,
    shiftKey,
    preventDefault: () => {
      state.defaultPrevented = true;
    },
    stopPropagation: () => {
      state.propagationStopped = true;
    },
    stopImmediatePropagation: () => {
      state.immediateStopped = true;
    },
  };
  return { event, state };
}

function createDispatcher() {
  type Listener = (e: FocusKeyEventLike) => void;
  const capture: Listener[] = [];
  const bubble: Listener[] = [];

  return {
    add(listener: Listener, useCapture: boolean) {
      (useCapture ? capture : bubble).push(listener);
    },
    dispatch(key: string, shiftKey = false) {
      const { event, state } = makeKeyEvent(key, shiftKey);
      for (const listener of [...capture]) {
        if (state.immediateStopped) break;
        listener(event);
      }
      if (!state.propagationStopped && !state.immediateStopped) {
        for (const listener of [...bubble]) {
          if (state.immediateStopped) break;
          listener(event);
        }
      }
      return state;
    },
  };
}

describe('modalFocusTrap shared modal layering & focus helpers', () => {
  it('closes only the topmost offline modal on Escape even when lower modals registered capture listeners first (point 6)', () => {
    const events: string[] = [];
    const dispatcher = createDispatcher();
    const legalContainer = makeContainer([makeFocusable('legal-close')]);
    const offlineContainer = makeContainer([makeFocusable('offline-play')]);

    const legal = createModalKeydownController({
      priority: MODAL_LAYER_PRIORITY.standard,
      getContainer: () => legalContainer,
      onEscape: () => events.push('legal'),
    });
    const offline = createModalKeydownController({
      priority: MODAL_LAYER_PRIORITY.offline,
      getContainer: () => offlineContainer,
      onEscape: () => events.push('offline'),
    });

    try {
      // Standard modal (legal/analytics) registered BEFORE offline modal
      dispatcher.add(legal.onKeyDown, true);
      dispatcher.add(offline.onKeyDown, true);
      dispatcher.add(() => events.push('bubble-listener'), false);

      const firstEscape = dispatcher.dispatch('Escape');
      assert.deepEqual(events, ['offline']);
      assert.equal(firstEscape.defaultPrevented, true);
      assert.equal(firstEscape.propagationStopped, true);
      assert.equal(firstEscape.immediateStopped, true);

      offline.dispose();
      const secondEscape = dispatcher.dispatch('Escape');
      assert.deepEqual(events, ['offline', 'legal']);
      assert.equal(secondEscape.defaultPrevented, true);
    } finally {
      offline.dispose();
      legal.dispose();
    }
  });

  it('orders equal-priority standard modals LIFO and keeps Tab trapped in the topmost layer only (point 6)', () => {
    const events: string[] = [];
    const firstBtn = makeFocusable('first');
    const secondBtn = makeFocusable('second');
    const lowerContainer = makeContainer([firstBtn]);
    const upperContainer = makeContainer([secondBtn]);
    const outsideNode = {} as unknown as Element;

    const lower = createModalKeydownController({
      priority: MODAL_LAYER_PRIORITY.standard,
      getContainer: () => lowerContainer,
      onEscape: () => events.push('lower'),
      getActiveElement: () => outsideNode,
    });
    const upper = createModalKeydownController({
      priority: MODAL_LAYER_PRIORITY.standard,
      getContainer: () => upperContainer,
      onEscape: () => events.push('upper'),
      getActiveElement: () => outsideNode,
    });

    try {
      const tab = makeKeyEvent('Tab');
      lower.onKeyDown(tab.event);
      upper.onKeyDown(tab.event);
      assert.equal(firstBtn.focusCount, 0);
      assert.equal(secondBtn.focusCount, 1);

      const esc = makeKeyEvent('Escape');
      lower.onKeyDown(esc.event);
      upper.onKeyDown(esc.event);
      assert.deepEqual(events, ['upper']);
    } finally {
      upper.dispose();
      lower.dispose();
    }
  });

  it('filters non-focusable/hidden elements and traps Tab inside StageAnalytics-style containers including SVG focusables (point 8)', () => {
    const closeBtn = makeFocusable('close');
    const hiddenBtn = makeFocusable('hidden', { hidden: true });
    const ariaHiddenBtn = makeFocusable('aria-hidden', { ariaHidden: 'true' });
    const displayNoneBtn = makeFocusable('display-none', { display: 'none' });
    const visibilityHiddenBtn = makeFocusable('vis-hidden', { visibility: 'hidden' });
    const noFocusFn = makeFocusable('no-focus', { omitFocus: true });
    const pieSlice = makeFocusable('svg-slice');

    const container = makeContainer([
      closeBtn,
      hiddenBtn,
      ariaHiddenBtn,
      displayNoneBtn,
      visibilityHiddenBtn,
      noFocusFn,
      pieSlice,
    ]);
    const readStyle = (el: FocusableElementLike) => {
      const fake = el as FakeFocusable;
      return {
        display: fake.display ?? 'block',
        visibility: fake.visibility ?? 'visible',
      };
    };

    const focusables = getFocusableElements(container, readStyle);
    assert.deepEqual(focusables, [closeBtn, pieSlice]);

    const wrapForward = makeKeyEvent('Tab', false);
    assert.equal(
      trapFocusInContainer(wrapForward.event, container, pieSlice as unknown as Element, readStyle),
      true
    );
    assert.equal(wrapForward.state.defaultPrevented, true);
    assert.equal(closeBtn.focusCount, 1);

    const wrapBackward = makeKeyEvent('Tab', true);
    assert.equal(
      trapFocusInContainer(wrapBackward.event, container, closeBtn as unknown as Element, readStyle),
      true
    );
    assert.equal(wrapBackward.state.defaultPrevented, true);
    assert.equal(pieSlice.focusCount, 1);

    const middleBtn = makeFocusable('middle');
    const threeContainer = makeContainer([closeBtn, middleBtn, pieSlice]);
    const middleTab = makeKeyEvent('Tab', false);
    assert.equal(
      trapFocusInContainer(
        middleTab.event,
        threeContainer,
        middleBtn as unknown as Element,
        readStyle
      ),
      false
    );
    assert.equal(middleTab.state.defaultPrevented, false);

    const emptyContainer = makeContainer([]);
    const emptyTab = makeKeyEvent('Tab', false);
    assert.equal(trapFocusInContainer(emptyTab.event, emptyContainer, null, readStyle), true);
    assert.equal(emptyContainer.containerFocusCount, 1);
  });

  it('pulls Tab/Shift+Tab back inside when focus is outside the card and guards isConnected on restore (point 9)', () => {
    const playBtn = makeFocusable('play');
    const linkBtn = makeFocusable('route');
    const card = makeContainer([playBtn, linkBtn]);
    const outsideBody = {} as unknown as Element;

    const tabFromOutside = makeKeyEvent('Tab', false);
    assert.equal(trapFocusInContainer(tabFromOutside.event, card, outsideBody), true);
    assert.equal(tabFromOutside.state.defaultPrevented, true);
    assert.equal(playBtn.focusCount, 1);

    const shiftTabFromOutside = makeKeyEvent('Tab', true);
    assert.equal(trapFocusInContainer(shiftTabFromOutside.event, card, outsideBody), true);
    assert.equal(shiftTabFromOutside.state.defaultPrevented, true);
    assert.equal(linkBtn.focusCount, 1);

    const shiftTabFromCard = makeKeyEvent('Tab', true);
    assert.equal(
      trapFocusInContainer(shiftTabFromCard.event, card, card as unknown as Element),
      true
    );
    assert.equal(shiftTabFromCard.state.defaultPrevented, true);
    assert.equal(linkBtn.focusCount, 2);

    let detachedFocusCalls = 0;
    let connectedFocusCalls = 0;
    assert.equal(
      restoreFocusSafely({
        isConnected: false,
        focus: () => {
          detachedFocusCalls += 1;
        },
      }),
      false
    );
    assert.equal(detachedFocusCalls, 0);
    assert.equal(
      restoreFocusSafely({
        isConnected: true,
        focus: () => {
          connectedFocusCalls += 1;
        },
      }),
      true
    );
    assert.equal(connectedFocusCalls, 1);
    assert.equal(restoreFocusSafely(null), false);
  });

  it('closes the settings popover only when focus moves outside both panel and trigger (point 10)', () => {
    const insidePanel = {} as unknown as Node;
    const triggerNode = {} as unknown as Node;
    const pageControl = {} as unknown as Node;
    const panel = { contains: (node: Node | null) => node === insidePanel };
    const trigger = { contains: (node: Node | null) => node === triggerNode };

    assert.equal(isFocusOutsideElements(null, [panel, trigger]), false);
    assert.equal(isFocusOutsideElements(insidePanel, [panel, trigger]), false);
    assert.equal(isFocusOutsideElements(triggerNode, [panel, trigger]), false);
    assert.equal(isFocusOutsideElements(pageControl, [panel, trigger]), true);
  });

  it('moves newsletter focus only on state transitions into completion or unsubscribe confirmation (point 11)', () => {
    // Mounting with an existing saved subscription must not steal focus (e.g. inline About -> Team form)
    assert.equal(
      resolveNewsletterFocusTarget(
        { savedStatus: 'subscribed', unsubRequestSent: false, hasUnsubTarget: false },
        { savedStatus: 'subscribed', unsubRequestSent: false, hasUnsubTarget: false }
      ),
      null
    );

    // Direct subscribe, OTP verify, resend -> already_subscribed, offline sync upgrade
    assert.equal(
      resolveNewsletterFocusTarget(
        { savedStatus: null, unsubRequestSent: false, hasUnsubTarget: false },
        { savedStatus: 'subscribed', unsubRequestSent: false, hasUnsubTarget: false }
      ),
      'done_heading'
    );
    assert.equal(
      resolveNewsletterFocusTarget(
        { savedStatus: null, unsubRequestSent: false, hasUnsubTarget: false },
        { savedStatus: 'already_subscribed', unsubRequestSent: false, hasUnsubTarget: false }
      ),
      'done_heading'
    );
    assert.equal(
      resolveNewsletterFocusTarget(
        { savedStatus: 'offline_saved', unsubRequestSent: false, hasUnsubTarget: false },
        { savedStatus: 'subscribed', unsubRequestSent: false, hasUnsubTarget: false }
      ),
      'done_heading'
    );

    // Clicking "Send unsubscribe link" in the unsubscribe confirmation card
    assert.equal(
      resolveNewsletterFocusTarget(
        { savedStatus: null, unsubRequestSent: false, hasUnsubTarget: true },
        { savedStatus: null, unsubRequestSent: true, hasUnsubTarget: true }
      ),
      'unsub_heading'
    );

    // Unsubscribe completion/confirmation when returning to email form or staying on done card
    assert.equal(
      resolveNewsletterFocusTarget(
        { savedStatus: 'subscribed', unsubRequestSent: false, hasUnsubTarget: false },
        { savedStatus: null, unsubRequestSent: true, hasUnsubTarget: false }
      ),
      'notice'
    );
    assert.equal(
      resolveNewsletterFocusTarget(
        { savedStatus: null, unsubRequestSent: false, hasUnsubTarget: false },
        { savedStatus: null, unsubRequestSent: true, hasUnsubTarget: false }
      ),
      'notice'
    );

    // Resetting back to the form should not trigger a done/notice jump
    assert.equal(
      resolveNewsletterFocusTarget(
        { savedStatus: 'subscribed', unsubRequestSent: true, hasUnsubTarget: false },
        { savedStatus: null, unsubRequestSent: false, hasUnsubTarget: false }
      ),
      null
    );
  });

  it('keeps a late answer in a covered dialog from pulling focus below the dialog on top', () => {
    const makeTarget = (isConnected = true) => {
      const el = { isConnected, count: 0, focus: () => { el.count += 1; } };
      return el;
    };
    const code = makeTarget();
    const play = makeTarget();
    const page = makeTarget();
    const layer = (priority: number, items: unknown[]) => createModalKeydownController({
      priority, getContainer: () => makeContainer([], items), onEscape: () => {},
    });
    assert.equal(focusInTopLayer(page), true);
    const newsletter = layer(MODAL_LAYER_PRIORITY.standard, [code]);
    assert.equal(focusInTopLayer(code), true);
    assert.equal(focusInTopLayer(page), false);
    const game = layer(MODAL_LAYER_PRIORITY.offline, [play]);
    assert.equal(focusInTopLayer(code), false);
    assert.equal(focusInTopLayer(play), true);
    game.dispose();
    assert.equal(focusInTopLayer(code), true);
    newsletter.dispose();
    assert.equal(focusInTopLayer(makeTarget(false)), false);
    assert.equal(focusInTopLayer(null), false);
    assert.deepEqual([code.count, play.count, page.count], [2, 1, 1]);
  });
});
