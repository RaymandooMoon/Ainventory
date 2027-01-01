import React from 'react';
import '../devHq.css';
import './execSuiteSlice.css';
import { applyQuickWorkspacePack } from './saasOnboardingHelpers.ts';
import { type PendingApprovalItem } from './ApprovalCommandInboxDrawer.tsx';
import { type QueuedCommandItem } from './OfficeIntegrationsDrawer.tsx';
import { parseExecSlashCommand } from './slashCommandParser.ts';
import type { CommandNotice, useSliceCoreState } from './execSliceCoreState.ts';
import type { useSliceLiveEffects } from './execSliceLiveEffects.ts';
import type { useSliceViewModel } from './execSliceViewModel.ts';

// The server keeps the 40 newest requests. Decisions do not change their order.
export function applyApprovalUpdate(prev: PendingApprovalItem[], item: PendingApprovalItem) {
  if (prev.some((p) => p.id === item.id)) return prev.map((p) => p.id === item.id ? item : p);
  const samples = prev.filter((p) => p.isSimulated);
  const real = [item, ...prev.filter((p) => !p.isSimulated)];
  return [...samples, ...real.slice(0, 40)];
}

export const COMMAND_LIMIT = 240;

/** An order the server refused. The box keeps its text; a shortcut has none. */
function notSentNotice(locale: string, fromInput: boolean): CommandNotice {
  const text = locale === 'en'
    ? `Not sent.${fromInput ? ' Your text is still here.' : ''}`
    : `보내지 못했어요.${fromInput ? ' 적은 내용은 그대로 있어요.' : ''}`;
  return { failed: true, text };
}

/** Directive, slash-command, approval and adapter handlers. */
export function createSliceCommandActions(
  s: ReturnType<typeof useSliceCoreState> & ReturnType<typeof useSliceLiveEffects> & ReturnType<typeof useSliceViewModel>,
) {
  const {
    ctrlRef,
    tenantGenerationRef,
    rehydrateStateRef,
    setSpatialToast,
    decidingApprovalRef,
    pack,
    setPack,
    setActivePackKey,
    setAllApprovals,
    setCommands,
    setLatestHeadline,
    setSyncingApprovals,
    setSyncNotice,
    commandInput,
    setCommandInput,
    commandSending,
    setCommandSending,
    setCommandFeedback,
    globalCommandInput,
    setGlobalCommandInput,
    setGlobalCommandNotice,
    handleRunLiveProbe,
    selectedLive,
  } = s;
  const unconfirmedNotice = (): CommandNotice => {
    rehydrateStateRef.current?.();
    return {
      failed: true,
      text: s.locale === 'en'
        ? 'Could not confirm it was sent. Please check the list.'
        : '보냈는지 확인하지 못했어요. 목록을 확인해 주세요.',
    };
  };
  const sendDirectiveText = async (rawNote: string, fromInput = false) => {
    const note = rawNote.trim();
    if (!note || !selectedLive || commandSending || rawNote.length > COMMAND_LIMIT) return;
    const gen = tenantGenerationRef.current;
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    let answered = false;
    setCommandSending(true);
    setCommandFeedback(null);
    try {
      const res = await fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/commands`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: 'message',
          agentId: selectedLive.id,
          note,
        }),
      });
      answered = true;
      if (!res.ok) throw new Error('offline');
      const { ok, command } = (await res.json()) as { ok?: boolean; command?: QueuedCommandItem };
      if (gen !== tenantGenerationRef.current) return;
      if (ok === false || !command?.id) throw new Error('Command not accepted');
      setCommands((prev) => [command, ...prev.filter((c) => c.id !== command.id)].slice(0, 20));
      if (fromInput) setCommandInput((current) => current === rawNote ? '' : current);
      const en = s.locale === 'en';
      setCommandFeedback({
        text: command.dispatchMode === 'oauth-worker'
          ? (en ? 'Sent to the connected worker.' : '연결된 작업자에게 전달했어요.')
          : (en ? 'Added to the queue.' : '대기열에 넣었어요.'),
      });
    } catch {
      if (gen !== tenantGenerationRef.current) return;
      setCommandFeedback(answered ? notSentNotice(s.locale, fromInput) : unconfirmedNotice());
    } finally {
      if (gen === tenantGenerationRef.current) {
        setCommandSending(false);
        window.setTimeout(() => {
          if (gen === tenantGenerationRef.current) setCommandFeedback(null);
        }, 3200);
      }
    }
  };

  const handleSendDirectCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendDirectiveText(commandInput, true);
  };

  // SaaS Stage 2: Global Slash Command Bar (`/goal`, `/meeting`, `/deploy`, `/status`)
  const handleSendGlobalSlashCommand = async (e?: React.FormEvent, explicitText?: string) => {
    if (e) e.preventDefault();
    const input = explicitText ?? globalCommandInput;
    const raw = input.trim();
    if (!raw || commandSending || input.length > COMMAND_LIMIT) return;
    const gen = tenantGenerationRef.current;

    const parsed = parseExecSlashCommand(raw, selectedLive?.id || 'exec-ceo', s.locale);
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    let answered = false;
    setCommandSending(true);
    setGlobalCommandNotice(null);

    try {
      const res = await fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/commands`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: parsed.kind === 'directive' ? 'message' : parsed.kind,
          agentId: parsed.targetAgentId,
          note: raw,
        }),
      });
      answered = true;
      if (!res.ok) throw new Error('offline');
      const { ok, command } = (await res.json()) as { ok?: boolean; command?: QueuedCommandItem };
      if (gen !== tenantGenerationRef.current) return;
      if (ok === false || !command?.id) throw new Error('Command not accepted');
      setCommands((prev) => [command, ...prev.filter((c) => c.id !== command.id)].slice(0, 20));
      if (parsed.kind === 'status') void handleRunLiveProbe();
      if (s.headlineLoadingRef) s.headlineLoadingRef.current = false;
      setLatestHeadline(parsed.relayHeadline);
      if (parsed.triggersBoardroom && parsed.kind === 'meeting') {
        ctrlRef.current?.triggerAppEvent('boardroom-council');
      } else {
        ctrlRef.current?.triggerRelayBriefing(parsed.relayHeadline, parsed.kind);
      }
      if (explicitText === undefined) {
        setGlobalCommandInput((current) => current === globalCommandInput ? '' : current);
      }
      const en = s.locale === 'en';
      const target = parsed.targetAgentId.replace('exec-', '').toUpperCase();
      setGlobalCommandNotice({
        text: parsed.kind === 'goal'
          ? (en ? 'Split for CEO→CTO→ARO and queued' : `CEO→CTO→ARO 3단계 분해 및 큐 적재 완료`)
          : (en ? `Command sent (${target})` : `지시 전송 완료 (${target})`),
      });
    } catch {
      if (gen !== tenantGenerationRef.current) return;
      setGlobalCommandNotice(answered ? notSentNotice(s.locale, explicitText === undefined) : unconfirmedNotice());
    } finally {
      if (gen === tenantGenerationRef.current) {
        setCommandSending(false);
        window.setTimeout(() => {
          if (gen === tenantGenerationRef.current) setGlobalCommandNotice(null);
        }, 3400);
      }
    }
  };

  // SaaS Stage 1: Self-Serve Quick Workspace Apply (switches pack only after server publish succeeds)
  const handleQuickWorkspaceApply = (next: { tenantId: string; brandName: string; githubRepo: string }) =>
    applyQuickWorkspacePack({
      pack,
      next,
      locale: s.locale,
      onApplied: (nextPack) => {
        setPack(nextPack);
        setActivePackKey('custom');
      },
    });

  // The response confirms server receipt only.
  const handleSendOnboardingTestSignal = async () => {
    const en = s.locale === 'en';
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    try {
      const res = await fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/test-signal`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentId: 'exec-cto',
          note: en ? 'Practice signal' : '연습 신호',
        }),
      });
      if (!res.ok) throw new Error('offline');
      const data = (await res.json()) as { latencyMs?: number };
      ctrlRef.current?.playSoundCue('approved');
      return { ok: true, latencyMs: data.latencyMs, message: en ? 'The server accepted the practice signal.' : '서버가 연습 신호를 받았어요.' };
    } catch {
      ctrlRef.current?.handlePlatformBridgeEvent({
        agentId: 'exec-cto',
        action: 'WORKING',
        sourceApp: 'onboarding-test',
        sourceKind: 'staged',
        title: en ? '[Practice] Local animation only' : '[연습] 화면에서만 보여 주는 동작',
        deskProps: { notebook: true, tablet: true },
      });
      ctrlRef.current?.playSoundCue('alert');
      return { ok: false, message: en ? 'Couldn’t confirm that the server got it. Check the chairman sign-in.' : '서버가 신호를 받았는지 확인하지 못했어요. 의장 로그인을 확인해 주세요.' };
    }
  };

  const handleSyncLiveApprovals = async () => {
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    const gen = tenantGenerationRef.current;
    const en = s.locale === 'en';
    const failed = en ? 'Could not read approval requests.' : '결재 요청을 읽지 못했습니다.';
    setSyncingApprovals(true);
    setSyncNotice(null);
    try {
      const res = await fetch(
        `/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/sync-live-approvals`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ githubRepo: pack.tenant.githubRepo || undefined }),
        }
      );
      if (gen !== tenantGenerationRef.current) return;
      if (!res.ok) {
        setSyncNotice(res.status === 401
          ? (en ? 'Sign in as an operator to sync.' : '운영자로 로그인해 주세요.')
          : failed);
        return;
      }
      const data = (await res.json()) as {
        complete?: boolean;
        addedCount?: number;
        sources?: { github?: number | null; cbt?: number | null };
      };
      if (gen !== tenantGenerationRef.current) return;
      rehydrateStateRef.current?.();
      const { complete, sources, addedCount } = data;
      if (!sources) {
        setSyncNotice(failed);
        return;
      }
      const message: string[] = [];
      if (sources.github !== undefined) message.push(`GitHub PR ${sources.github ?? '–'}`);
      if (sources.cbt !== undefined) message.push(`CBT ${sources.cbt ?? '–'}`);
      if (message.length === 0) {
        setSyncNotice(en ? 'No source of approval requests is connected.' : '결재 요청을 읽어 올 출처가 연결되어 있지 않습니다.');
        return;
      }
      if (complete || addedCount) {
        message.push(en ? `Added ${addedCount ?? '–'}` : `새 결재 ${addedCount ?? '–'}건`);
      }
      if (!complete) {
        message.push(en ? 'Could not read the sources marked –.' : '–로 표시된 출처를 읽지 못했습니다.');
      }
      setSyncNotice(message.join(' · '));
    } catch {
      if (gen !== tenantGenerationRef.current) return;
      setSyncNotice(failed);
    } finally {
      if (gen === tenantGenerationRef.current) {
        setSyncingApprovals(false);
        window.setTimeout(() => {
          if (gen === tenantGenerationRef.current) setSyncNotice(null);
        }, 4000);
      }
    }
  };

  const handleExecuteApproval = async (item: PendingApprovalItem, note?: string) => {
    const en = s.locale === 'en';
    if (item.isSimulated) {
      setAllApprovals((prev) =>
        prev.map((a) => (a.id === item.id ? { ...a, status: 'approved', executionStatus: 'executed' } : a))
      );
      ctrlRef.current?.playSoundCue('approved');
      return { ok: true, summary: en ? 'Approved locally for this staged item only.' : '연출 항목을 로컬에서만 승인 처리했습니다.' };
    }
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    const gen = tenantGenerationRef.current;
    try {
      const res = await fetch(
        `/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/approvals/${encodeURIComponent(item.id)}/execute`,
        {
          method: 'POST',
          credentials: 'include',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            confirm: true,
            actionType: item.actionType || 'standard',
            note,
            payload: item.meta || {},
          }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        manualUrl?: string | null;
        approval?: PendingApprovalItem;
        execution?: { summary?: string; error?: string; manualUrl?: string | null };
      };
      // 답이 오는 사이 다른 회사로 바꿨으면 그 회사 목록에 넣지 않습니다.
      if (data.approval && gen === tenantGenerationRef.current) {
        setAllApprovals((prev) => applyApprovalUpdate(prev, data.approval!));
      }
      if (res.ok && data.ok) {
        ctrlRef.current?.playSoundCue('approved');
        return { ok: true, summary: data.execution?.summary || (en ? 'Step 2 complete' : '2단계 실행 완료') };
      }
      ctrlRef.current?.playSoundCue('alert');
      return {
        ok: false,
        error: data.error || data.execution?.error || (en ? `Run failed (HTTP ${res.status})` : `실행 실패 (HTTP ${res.status})`),
        manualUrl: data.manualUrl || data.execution?.manualUrl || item.externalUrl || null,
      };
    } catch {
      return { ok: false, error: en ? 'Could not reach the execution API.' : '실행 API 연결에 실패했습니다.', manualUrl: item.externalUrl || null };
    }
  };

  /** 연습 신호는 서버로 보내지 않습니다. 실제 결재함과 연동 상태에 지어낸 값이 섞이지 않게 합니다. */
  const handleTriggerAdapterSample = (source: 'github' | 'stitch' | 'gemini-browser' | 'cloudflare' | 'gcp') => {
    const en = s.locale === 'en';
    if (source === 'github') {
      const sample: PendingApprovalItem = {
        id: `apr_local_${Date.now()}`,
        agentId: 'exec-cto',
        sourceApp: 'github',
        actionType: 'standard',
        title: en ? '[Practice] Preview of a GitHub approval' : '[연습] GitHub 결재가 오면 이렇게 보여요',
        summary: en ? 'Approving this runs nothing.' : '승인해도 아무것도 실행되지 않아요.',
        externalUrl: `https://github.com/${pack.tenant.githubRepo || 'RaymandooMoon/Ainventory'}/pulls`,
        status: 'pending',
        isSimulated: true,
      };
      setAllApprovals((prev) => [sample, ...prev]);
    }
    ctrlRef.current?.handlePlatformBridgeEvent({
      agentId: source === 'gemini-browser' ? 'exec-aro' : source === 'stitch' ? 'exec-ceo' : 'exec-cto',
      action: source === 'github' ? 'APPROVAL_REQUEST' : 'WORKING',
      sourceApp: source,
      sourceKind: 'staged',
      title: en ? `[Practice] Preview of a ${source} signal` : `[연습] ${source} 신호가 오면 이렇게 움직여요`,
      deskProps: source === 'github' ? { documents: true, tablet: true } : { tablet: true },
    });
  };

  const handleTriggerLiveMcpApproval = () => {
    const en = s.locale === 'en';
    const localItem: PendingApprovalItem = {
      id: `apr_local_${Date.now()}`,
      agentId: 'exec-cto',
      sourceApp: 'github',
      actionType: 'standard',
      title: en ? 'Practice approval (staged)' : '연습용 결재 (연출)',
      summary: en ? 'Practice only. Approving this runs nothing.' : '화면 반응을 보는 연습입니다. 승인해도 아무것도 실행되지 않아요.',
      status: 'pending',
      isSimulated: true,
    };
    setAllApprovals((prev) => [localItem, ...prev]);
    ctrlRef.current?.handlePlatformBridgeEvent({
      agentId: 'exec-cto',
      action: 'APPROVAL_REQUEST',
      sourceApp: 'github',
      sourceKind: 'staged',
      title: localItem.title,
      deskProps: { documents: true },
    });
  };

  const handleApprovalDecision = async (item: PendingApprovalItem, kind: 'approve' | 'reject') => {
    const en = s.locale === 'en';
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    const gen = tenantGenerationRef.current;
    const markDecided = () => {
      setAllApprovals((prev) =>
        prev.map((a) => (a.id === item.id ? { ...a, status: kind === 'approve' ? 'approved' : 'rejected' } : a))
      );
      ctrlRef.current?.playSoundCue(kind === 'approve' ? 'approved' : 'rejected');
    };
    if (item.isSimulated) {
      markDecided();
      ctrlRef.current?.handlePlatformBridgeEvent({
        agentId: item.agentId,
        action: 'COMPLETE',
        sourceApp: 'human-command',
        sourceKind: 'staged',
        title: kind === 'approve'
          ? (en ? 'Practice approval pressed. Nothing ran.' : '연습용 승인을 눌렀어요. 실행된 것은 없어요.')
          : (en ? 'Practice decline pressed.' : '연습용 반려를 눌렀어요.'),
        deskProps: { documents: false },
      });
      return;
    }
    if (decidingApprovalRef.current) return;
    decidingApprovalRef.current = item.id;
    // 서버가 받았다고 답한 뒤에만 처리된 것으로 바꿉니다. 실패하면 결재는 그대로 남고 이유를 알립니다.
    const failed = (reason: string) => {
      if (gen !== tenantGenerationRef.current) return;
      ctrlRef.current?.playSoundCue('alert');
      setSpatialToast(
        en
          ? `Could not ${kind === 'approve' ? 'approve' : 'decline'}. ${reason}`
          : `${kind === 'approve' ? '승인' : '반려'}하지 못했어요. ${reason}`
      );
      window.setTimeout(() => setSpatialToast(null), 5000);
      rehydrateStateRef.current?.();
    };
    try {
      const res = await fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/commands`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, approvalId: item.id, agentId: item.agentId }),
      });
      const data = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (gen !== tenantGenerationRef.current) return;
      if (!res.ok || data?.ok === false) {
        failed(
          data?.error === 'APPROVAL_IN_PROGRESS'
            ? (en ? 'Being handled elsewhere. Try again if it stays after 2 minutes.' : '다른 곳에서 처리하는 중이에요. 2분 뒤에도 남아 있으면 다시 눌러 주세요.')
            : res.status === 409
            ? (en ? 'Already handled.' : '이미 처리된 결재예요.')
            : res.status === 401 || res.status === 403
              ? (en ? 'Please sign in as Chairman again.' : '의장 로그인을 다시 해 주세요.')
              : (en ? 'Please try again in a moment.' : '잠시 뒤 다시 눌러 주세요.')
        );
        return;
      }
      markDecided();
    } catch {
      failed(en ? 'Check your connection.' : '연결을 확인해 주세요.');
    } finally {
      decidingApprovalRef.current = null;
    }
  };

  return { sendDirectiveText, handleSendDirectCommand, handleSendGlobalSlashCommand, handleQuickWorkspaceApply, handleSendOnboardingTestSignal, handleSyncLiveApprovals, handleExecuteApproval, handleTriggerAdapterSample, handleTriggerLiveMcpApproval, handleApprovalDecision };
}
