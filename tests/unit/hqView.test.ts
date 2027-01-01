// [UPM-HQ-04] VITE_HQ_CHARM flag keeps /hq on the connect page by default
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { resolveHqView } from '../../src/hq/hqView.ts';

describe('resolveHqView', () => {
  it('keeps /connect when the Charm flag is off, whatever the URL asks for', () => {
    assert.equal(resolveHqView('?view=charm', undefined), 'connect');
    assert.equal(resolveHqView('?view=charm', '0'), 'connect');
    assert.equal(resolveHqView('?view=charm', 'true'), 'connect');
  });

  it('opens the Charm view only with the flag on and ?view=charm', () => {
    assert.equal(resolveHqView('?view=charm', '1'), 'charm');
    assert.equal(resolveHqView('', '1'), 'connect');
    assert.equal(resolveHqView('?view=office', '1'), 'connect');
  });

  it('opens the account screen without any build flag', () => {
    assert.equal(resolveHqView('?view=account', undefined), 'account');
    assert.equal(resolveHqView('?view=account&do=delete', '0'), 'account');
  });

  it('opens the public demo view without any build flag', () => {
    assert.equal(resolveHqView('?view=demo', undefined), 'demo');
    assert.equal(resolveHqView('?view=demo', '0'), 'demo');
    assert.equal(resolveHqView('?view=demo&lang=ko', ''), 'demo');
    assert.equal(resolveHqView('?view=demo', '1'), 'demo');
  });
});

// Node strips TS but needs the project's JSX transform for the views.
import { registerHooks } from 'node:module';
import { readFileSync } from 'node:fs';
import { transformSync } from 'rolldown/utils';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';

const views = registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', shortCircuit: true, source: '' };
    if (!url.endsWith('.tsx')) return next(url, context);
    const source = transformSync(url, readFileSync(new URL(url), 'utf8'), { jsx: { runtime: 'automatic' } }).code;
    return { format: 'module', shortCircuit: true, source };
  },
});
const { ConnectOpeningStage } = await import('../../src/hq/connect/ConnectOpeningStage.tsx');
const { DemoPage } = await import('../../src/hq/DemoPage.tsx');
const { AccountPage } = await import('../../src/hq/account/AccountPage.tsx');
const { AdminKeyCard } = await import('../../src/hq/account/AdminKeys.tsx');
const { renderControlBar, renderPublicTopBar } = await import('../../src/dev-hq/exec-slice/execSliceTopBarsView.tsx');
const { SaasOnboardingShareDrawer } = await import('../../src/dev-hq/exec-slice/SaasOnboardingShareDrawer.tsx');
views.deregister();

for (const lang of ['ko', 'en'] as const) {
  const en = lang === 'en';
  it(`asks the owner for an unchecked age answer on keys that still need it (${lang})`, () => {
    const props = { lang, accountId: 'usr', workspaceId: 'ws', owner: true };
    const existing = { id: 'id', maskedPrefix: '…', provider: 'openai' as const, ageConfirmed: false };
    const pending = renderToStaticMarkup(createElement(AdminKeyCard, { ...props, connector: existing }));
    const confirmed = renderToStaticMarkup(createElement(AdminKeyCard, { ...props, connector: { ...existing, ageConfirmed: true } }));
    const admin = renderToStaticMarkup(createElement(AdminKeyCard, { ...props, owner: false, connector: existing }));
    assert.equal(pending.match(/type="checkbox"/g)?.length, 1);
    assert.doesNotMatch(pending, / checked/);
    assert.ok(pending.includes(en ? 'I am 16 or older' : '만 16세 이상입니다'));
    assert.ok(pending.includes(en ? 'Remove key' : '키 지우기'));
    assert.match(pending, en ? /needs age confirmation/ : /나이 확인이 필요/);
    assert.doesNotMatch(confirmed + admin, /type="checkbox"/);
  });

  it(`exposes the example badge beside replay with either cast (${lang})`, () => {
    const agent = { id: 'test', displayName: 'Test AI', toolKind: 'test', appearance: null };
    for (const agents of [[], [agent]]) {
      const html = renderToStaticMarkup(createElement(ConnectOpeningStage, { lang, agents }));
      const badge = html.match(/<span class="hq-stage-badge".*?<button/)?.[0] ?? '';
      assert.ok(badge.includes(en ? 'Example scene' : '예시 장면'));
      assert.doesNotMatch(badge, /aria-hidden/);
      assert.doesNotMatch(html, /Your AI is on its way|AI가 출근하는 중/);
      if (agents.length) assert.match(html, /Test AI/);
    }
  });

  it(`offers no delete button before the account is read (${lang})`, () => {
    for (const search of ['?view=account', '?view=account&do=delete']) {
      const html = renderToStaticMarkup(createElement(AccountPage, { lang, search }));
      assert.match(html, en ? /Loading/ : /불러오는 중/);
      assert.doesNotMatch(html, /hq-account-(delete|word|download)/);
    }
  });

  it(`keeps the full demo banner outside text hidden in icon mode (${lang})`, () => {
    const html = renderToStaticMarkup(createElement(DemoPage, { initialLang: lang }));
    const banner = html.match(/<p class="hq-demo-banner".*?<\/p>/)?.[0] ?? '';
    assert.ok(
      banner
        .replace(/<span class="hq-demo-word">.*?<\/span>/g, '')
        .includes(en ? 'Demo · made-up data' : '시연 · 가짜 자료')
    );
  });

  it(`explains the limits of the practice signal (${lang})`, () => {
    const props = { locale: lang, tenantId: 'sample', brandName: 'Sample', githubRepo: '' };
    const html = renderToStaticMarkup(createElement(SaasOnboardingShareDrawer, props as React.ComponentProps<typeof SaasOnboardingShareDrawer>));
    assert.match(html, en ? /server.*practice signal.*AI connection.*screen update/i : /서버.*연습 신호.*AI 연결.*화면 갱신/);
    assert.doesNotMatch(html, /30초|SSE|실시간/);
  });
}

const bar = {
  pack: { tenant: { brandName: 'Sample' } }, activeSkin: {}, approvals: [], activePresets: [],
  boardCopy: { sourceKey: { labels: {} } }, liveOpsTasks: { activeTasks: [] }, locale: 'ko',
};
type Bar = Parameters<typeof renderControlBar>[0];

it('only a successful board read turns the monitor green, even when open', () => {
  for (const status of ['loading', 'ready', 'error', 'locked']) {
    for (const rightDrawer of ['none', 'monitor']) {
      const props = { ...bar, showsDevBoard: true, devBoard: { status }, rightDrawer };
      const html = renderToStaticMarkup(renderControlBar(props as unknown as Bar));
      const button = html.match(/data-testid="slice-toggle-monitor".*?<\/button>/)?.[0] ?? '';
      assert.match(button, />모니터<\/button>/);
      assert.equal(/4ade80|166534|86efac|74, 222, 128/i.test(button), status === 'ready');
    }
  }
});

it('labels recent reports independently of the socket', () => {
  const nowMs = Date.now();
  const agents = [{ reportedStatus: { updatedAt: new Date(nowMs).toISOString() } }];
  const mooncrew = { live: false, office: { kind: 'ready', agents } };
  const props = { ...bar, nowMs, mooncrewMode: true, publicViewMode: true, mooncrew };
  assert.match(renderToStaticMarkup(renderPublicTopBar(props as unknown as Bar)), /최근 보고 있음/);
  const older = { ...props, nowMs: nowMs + 121_000, mooncrew: { ...mooncrew, live: true } };
  const olderHtml = renderToStaticMarkup(renderPublicTopBar(older as unknown as Bar));
  assert.match(olderHtml, /최근 보고 없음 · 내 AI 동료들/);
  assert.doesNotMatch(olderHtml, /연출 · 내 AI 동료들/, 'a real team is never called staged');
  const nobody = { ...older, mooncrew: { ...older.mooncrew, office: { kind: 'ready', agents: [] } } };
  assert.match(renderToStaticMarkup(renderPublicTopBar(nobody as unknown as Bar)), /연출 · 내 AI 동료들/);
});

it('uses the linked project read when there is no development board', () => {
  for (const projectSnapshot of [null, { linked: false }, { linked: true }]) {
    const props = { ...bar, locale: 'en', showsDevBoard: false, projectSnapshot, isNoir: true };
    const html = renderToStaticMarkup(renderControlBar(props as unknown as Bar));
    const button = html.match(/data-testid="slice-toggle-monitor".*?<\/button>/)?.[0] ?? '';
    assert.match(button, />Monitor<\/button>/);
    assert.equal(/86efac/i.test(button), !!projectSnapshot?.linked);
  }
});

it('identifies staged office meetings and status requests without promising live readings', async () => {
  const { DEV_HQ_COPY } = await import('../../src/dev-hq/devHqCopy.ts');
  const { parseExecSlashCommand } = await import('../../src/dev-hq/exec-slice/slashCommandParser.ts');
  assert.match(DEV_HQ_COPY.en.boardVotingLabel, /staged/i);
  assert.match(DEV_HQ_COPY.ko.boardVotingLabel, /연출/);
  assert.doesNotMatch(parseExecSlashCommand('/status').relayHeadline, /실시간/);
});
