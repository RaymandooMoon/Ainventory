import React from 'react';
import '../devHq.css';
import './execSuiteSlice.css';
import { type OfficePackManifest } from '../../office-platform/officePackSchema.ts';
import { type PendingApprovalItem } from './ApprovalCommandInboxDrawer.tsx';
import { type QueuedCommandItem } from './OfficeIntegrationsDrawer.tsx';
import { parseExecSlashCommand } from './slashCommandParser.ts';
import type { useSliceCoreState } from './execSliceCoreState.ts';
import type { useSliceLiveEffects } from './execSliceLiveEffects.ts';
import type { useSliceViewModel } from './execSliceViewModel.ts';

/** Directive, slash-command, approval and adapter handlers. */
export function createSliceCommandActions(
  s: ReturnType<typeof useSliceCoreState> & ReturnType<typeof useSliceLiveEffects> & ReturnType<typeof useSliceViewModel>,
) {
  const {
    ctrlRef,
    tenantGenerationRef,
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
  const sendDirectiveText = async (rawNote: string) => {
    const note = rawNote.trim();
    if (!note || !selectedLive || commandSending) return;
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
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
      if (!res.ok) throw new Error('offline');
      const data = (await res.json()) as { command?: QueuedCommandItem };
      if (data.command) {
        setCommands((prev) => [data.command!, ...prev.filter((c) => c.id !== data.command!.id)].slice(0, 20));
      }
      setCommandInput('');
      setCommandFeedback('Pull 큐 적재 + Gemini 1차 브리핑 생성 중...');
    } catch {
      // Offline preview visual fallback
      ctrlRef.current?.handlePlatformBridgeEvent({
        agentId: selectedLive.id,
        action: 'WORKING',
        sourceApp: 'human-command',
        sourceKind: 'staged',
        title: note,
        deskProps: { notebook: true },
      });
      setCommandInput('');
      setCommandFeedback('로컬 프리뷰 지시 반영됨');
    } finally {
      setCommandSending(false);
      window.setTimeout(() => setCommandFeedback(null), 3200);
    }
  };

  const handleSendDirectCommand = async (e: React.FormEvent) => {
    e.preventDefault();
    await sendDirectiveText(commandInput);
  };

  // SaaS Stage 2: Global Slash Command Bar (`/goal`, `/meeting`, `/deploy`, `/status`)
  const handleSendGlobalSlashCommand = async (e?: React.FormEvent, explicitText?: string) => {
    if (e) e.preventDefault();
    const raw = (explicitText ?? globalCommandInput).trim();
    if (!raw || commandSending) return;

    const parsed = parseExecSlashCommand(raw, selectedLive?.id || 'exec-ceo');
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    setCommandSending(true);
    setGlobalCommandNotice(null);

    if (parsed.kind === 'status') {
      void handleRunLiveProbe();
    }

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
      if (!res.ok) throw new Error('offline');
      const data = (await res.json()) as { command?: QueuedCommandItem };
      if (data.command) {
        setCommands((prev) => [data.command!, ...prev.filter((c) => c.id !== data.command!.id)].slice(0, 20));
      }
      setLatestHeadline(parsed.relayHeadline);
      if (parsed.triggersBoardroom && parsed.kind === 'meeting') {
        ctrlRef.current?.triggerAppEvent('boardroom-council');
      } else {
        ctrlRef.current?.triggerRelayBriefing(parsed.relayHeadline, parsed.kind);
      }
      setGlobalCommandInput('');
      setGlobalCommandNotice(
        parsed.kind === 'goal'
          ? `CEO→CTO→ARO 3단계 분해 및 큐 적재 완료`
          : `지시 전송 완료 (${parsed.targetAgentId.replace('exec-', '').toUpperCase()})`
      );
    } catch {
      for (const step of parsed.steps.length > 0 ? parsed.steps : [{ agentId: parsed.targetAgentId, roleLabel: 'EXEC', task: parsed.relayHeadline }]) {
        ctrlRef.current?.handlePlatformBridgeEvent({
          agentId: step.agentId,
          action: parsed.kind === 'meeting' ? 'MEETING' : 'WORKING',
          sourceApp: 'slash-command',
          sourceKind: 'staged',
          title: step.task,
          deskProps: { notebook: true },
        });
      }
      ctrlRef.current?.triggerRelayBriefing(parsed.relayHeadline, parsed.kind);
      setLatestHeadline(parsed.relayHeadline);
      setGlobalCommandInput('');
      setGlobalCommandNotice('로컬 프리뷰 명령 반영 완료');
    } finally {
      setCommandSending(false);
      window.setTimeout(() => setGlobalCommandNotice(null), 3400);
    }
  };

  // SaaS Stage 1: Self-Serve Quick Workspace Apply (Updates brand, tenantId, GitHub repo immediately)
  const handleQuickWorkspaceApply = async (next: { tenantId: string; brandName: string; githubRepo: string }) => {
    const nextPack: OfficePackManifest = {
      ...pack,
      packId: `${next.tenantId}-pack-v1`,
      tenant: {
        ...pack.tenant,
        tenantId: next.tenantId,
        brandName: next.brandName,
        githubRepo: next.githubRepo,
      },
    };
    setPack(nextPack);
    setActivePackKey('custom');
    try {
      const res = await fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(next.tenantId)}/pack`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pack: nextPack }),
      });
      if (res.ok) {
        return { ok: true, message: `${next.brandName} (${next.tenantId}) 라이브 워크스페이스 발행 완료` };
      }
      return { ok: true, message: `${next.brandName} 프리뷰 적용됨 (서버 발행은 API 키 설정 후 저장)` };
    } catch {
      return { ok: true, message: `${next.brandName} 로컬 프리뷰 워크스페이스 적용 완료` };
    }
  };

  // SaaS Stage 1: Instant 30-Second Connection Test Signal
  const handleSendOnboardingTestSignal = async () => {
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    try {
      const res = await fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/test-signal`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          agentId: 'exec-cto',
          note: `${pack.tenant.brandName} 30초 연동 테스트 신호 수신 완료`,
        }),
      });
      if (!res.ok) throw new Error('offline');
      const data = (await res.json()) as { latencyMs?: number };
      ctrlRef.current?.playSoundCue('approved');
      return { ok: true, latencyMs: data.latencyMs, message: '실시간 브리지 신호 수신 확인 완료' };
    } catch {
      ctrlRef.current?.handlePlatformBridgeEvent({
        agentId: 'exec-cto',
        action: 'WORKING',
        sourceApp: 'onboarding-test',
        sourceKind: 'staged',
        title: `${pack.tenant.brandName} 30초 연동 테스트 신호 수신 완료`,
        deskProps: { notebook: true, tablet: true },
      });
      ctrlRef.current?.playSoundCue('approved');
      return { ok: true, message: '로컬 무대 테스트 신호 반응 확인됨' };
    }
  };

  const handleSyncLiveApprovals = async () => {
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    const gen = tenantGenerationRef.current;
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
        setSyncNotice(res.status === 401 || res.status === 503 ? '운영자 세션 또는 API 키 인증이 필요합니다.' : '실데이터 동기화 요청에 실패했습니다.');
        return;
      }
      const data = (await res.json()) as {
        ok?: boolean;
        addedCount?: number;
        totalScanned?: number;
        approvals?: PendingApprovalItem[];
      };
      if (gen !== tenantGenerationRef.current) return;
      if (Array.isArray(data.approvals)) {
        setAllApprovals(data.approvals);
      }
      setSyncNotice(
        data.addedCount && data.addedCount > 0
          ? `신규 결재 ${data.addedCount}건 동기화 완료 (총 스캔 ${data.totalScanned ?? data.addedCount}건)`
          : `최신 상태입니다 (열린 PR · CBT ${data.totalScanned ?? 0}건 스캔됨)`
      );
    } catch {
      if (gen !== tenantGenerationRef.current) return;
      setSyncNotice('네트워크 연결을 확인해 주세요.');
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
    if (item.isSimulated) {
      setAllApprovals((prev) =>
        prev.map((a) => (a.id === item.id ? { ...a, status: 'approved', executionStatus: 'executed' } : a))
      );
      ctrlRef.current?.playSoundCue('approved');
      return { ok: true, summary: '연출 항목을 로컬에서만 승인 처리했습니다.' };
    }
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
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
      if (data.approval) {
        setAllApprovals((prev) => [data.approval!, ...prev.filter((a) => a.id !== data.approval!.id)].slice(0, 25));
      }
      if (res.ok && data.ok) {
        ctrlRef.current?.playSoundCue('approved');
        return { ok: true, summary: data.execution?.summary || '2단계 실행 완료' };
      }
      ctrlRef.current?.playSoundCue('alert');
      return {
        ok: false,
        error: data.error || data.execution?.error || `실행 실패 (HTTP ${res.status})`,
        manualUrl: data.manualUrl || data.execution?.manualUrl || item.externalUrl || null,
      };
    } catch {
      return { ok: false, error: '실행 API 연결에 실패했습니다.', manualUrl: item.externalUrl || null };
    }
  };

  const handleTriggerAdapterSample = async (source: 'github' | 'stitch' | 'gemini-browser' | 'cloudflare' | 'gcp') => {
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    const endpoint =
      source === 'github'
        ? `/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/adapters/github`
        : source === 'cloudflare'
          ? `/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/adapters/cloudflare`
          : source === 'gcp'
            ? `/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/adapters/gcp`
            : `/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/adapters/agent-tool`;

    const payload =
      source === 'github'
        ? {
            event: 'pull_request',
            action: 'opened',
            repository: { full_name: pack.tenant.githubRepo || 'RaymandooMoon/Ainventory' },
            pull_request: {
              number: 142,
              title: 'Spatial AI HQ 실전 브리지 · OLED 워룸 연동',
              html_url: `https://github.com/${pack.tenant.githubRepo || 'RaymandooMoon/Ainventory'}/pulls`,
              user: { login: 'RaymandooMoon' },
            },
          }
        : source === 'cloudflare'
          ? {
              alert_type: 'pages_deployment',
              severity: 'info',
              text: 'ainvtry.com Pages 프로덕션 배포 완료 (Edge 38ms)',
              url: pack.tenant.probeUrl || 'https://ainvtry.com/dev-slice/',
            }
          : source === 'gcp'
            ? {
                incident: {
                  state: 'closed',
                  policy_name: 'Cloud Run Latency SLO',
                  summary: 'ainventory-api 응답 지연 정상화 (p95 84ms)',
                  url: 'https://console.cloud.google.com/run',
                },
              }
            : source === 'stitch'
              ? {
                  source: 'stitch',
                  phase: 'START',
                  agentId: 'exec-ceo',
                  screenName: 'WarRoom-HUD-v2',
                  title: 'Google Stitch 시안 B 디자인 토큰 동기화 중',
                  externalUrl: 'https://stitch.withgoogle.com/',
                }
              : {
                  source: 'gemini-browser',
                  phase: 'COMPLETE',
                  agentId: 'exec-aro',
                  title: 'Gemini 가상 브라우저 모바일 390px Visual QC PASS',
                  externalUrl: pack.tenant.probeUrl || 'https://ainvtry.com/dev-slice/',
                };

    try {
      const res = await fetch(endpoint, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error('offline');
    } catch {
      // Static preview fallback
      ctrlRef.current?.handlePlatformBridgeEvent({
        agentId: source === 'gemini-browser' ? 'exec-aro' : source === 'stitch' ? 'exec-ceo' : 'exec-cto',
        action: source === 'github' ? 'APPROVAL_REQUEST' : 'WORKING',
        sourceApp: source,
        sourceKind: 'staged',
        title: `${source} 실전 신호 수신 (로컬 프리뷰)`,
        deskProps: source === 'github' ? { documents: true, tablet: true } : { tablet: true },
      });
    }
  };

  const handleTriggerLiveMcpApproval = async () => {
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    const payload = {
      jsonrpc: '2.0',
      id: Date.now(),
      method: 'tools/call',
      params: {
        name: 'office_request_approval',
        arguments: {
          agentId: 'exec-cto',
          sourceApp: 'github',
          title: 'PR #128 프로덕션 배포 승인 요청',
          summary: 'E2E 136건 통과 · 번들 크기 -4% 확인됨. 승인 시 자동 머지 실행.',
          externalUrl: `https://github.com/${pack.tenant.githubRepo || 'RaymandooMoon/Ainventory'}/pulls`,
        },
      },
    };
    try {
      const res = await fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/mcp`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error('offline');
    } catch {
      const localItem: PendingApprovalItem = {
        id: `apr_local_${Date.now()}`,
        agentId: 'exec-cto',
        sourceApp: 'github',
        actionType: 'standard',
        title: 'PR #128 프로덕션 배포 승인 요청',
        summary: 'E2E 136건 통과 · 번들 크기 -4% 확인됨. 승인 시 자동 머지 실행.',
        externalUrl: 'https://github.com/RaymandooMoon/Ainventory/pulls',
        status: 'pending',
        isSimulated: true,
      };
      setAllApprovals((prev) => [localItem, ...prev].slice(0, 25));
      ctrlRef.current?.handlePlatformBridgeEvent({
        agentId: 'exec-cto',
        action: 'APPROVAL_REQUEST',
        sourceApp: 'github',
        sourceKind: 'staged',
        title: localItem.title,
        externalUrl: localItem.externalUrl,
        deskProps: { documents: true },
      });
    }
  };

  const handleApprovalDecision = async (item: PendingApprovalItem, kind: 'approve' | 'reject') => {
    const tenantId = pack.tenant.tenantId || 'invtry-hq';
    setAllApprovals((prev) =>
      prev.map((a) => (a.id === item.id ? { ...a, status: kind === 'approve' ? 'approved' : 'rejected' } : a))
    );
    ctrlRef.current?.playSoundCue(kind === 'approve' ? 'approved' : 'rejected');
    if (item.isSimulated) {
      ctrlRef.current?.handlePlatformBridgeEvent({
        agentId: item.agentId,
        action: kind === 'approve' ? 'WORKING' : 'COMPLETE',
        sourceApp: 'human-command',
        sourceKind: 'staged',
        title: kind === 'approve' ? `승인 확인! "${item.title}" 즉시 실행합니다.` : `"${item.title}" 반려 확인했습니다.`,
        deskProps: { documents: false },
      });
      return;
    }
    try {
      await fetch(`/api/office-platform/v1/tenants/${encodeURIComponent(tenantId)}/commands`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ kind, approvalId: item.id, agentId: item.agentId }),
      });
    } catch {
      ctrlRef.current?.handlePlatformBridgeEvent({
        agentId: item.agentId,
        action: kind === 'approve' ? 'WORKING' : 'COMPLETE',
        sourceApp: 'human-command',
        sourceKind: 'staged',
        title: kind === 'approve' ? `승인 확인! "${item.title}" 즉시 실행합니다.` : `"${item.title}" 반려 확인했습니다.`,
        deskProps: { documents: false },
      });
    }
  };

  return { sendDirectiveText, handleSendDirectCommand, handleSendGlobalSlashCommand, handleQuickWorkspaceApply, handleSendOnboardingTestSignal, handleSyncLiveApprovals, handleExecuteApproval, handleTriggerAdapterSample, handleTriggerLiveMcpApproval, handleApprovalDecision };
}
