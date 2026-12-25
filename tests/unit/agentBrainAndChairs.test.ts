import assert from 'node:assert/strict';
import test from 'node:test';
import {
  ALLOWED_AGENT_BRAIN_MODELS,
  createAgentBrainRegistry,
  sanitizeBrainModelId,
} from '../../server/officeAgentBrainService.js';
import {
  applyBrainDecisionToAgent,
  createInitialExecutiveAgents,
  stepExecutiveAutonomousLife,
  type MultiRoomNavGrids,
} from '../../src/dev-hq/exec-slice/execAutonomousLife.ts';
import { buildBoardroomWalkmaskGrid } from '../../src/dev-hq/exec-slice/boardroomSceneData.ts';
import {
  createInitialChairEntities,
  EXEC_CHAIR_SPECS,
  updateChairEntities,
} from '../../src/dev-hq/exec-slice/chairEntities.ts';
import {
  buildSuiteWalkmaskGrid,
  EXEC_TRIUMVIRATE_BLUEPRINTS,
  isGridCellWalkable,
  sampleRandomWalkablePoint,
} from '../../src/dev-hq/exec-slice/execSuiteSceneData.ts';

test('Track 1 Brain: model allowlist rejects deprecated/unknown IDs and preserves active Gemini models', () => {
  assert.equal(ALLOWED_AGENT_BRAIN_MODELS.length >= 3, true);
  assert.equal(sanitizeBrainModelId('gemini-4-hydrogen'), 'gemini-4-hydrogen');
  assert.equal(sanitizeBrainModelId('gemini-3.1-flash-lite'), 'gemini-3.1-flash-lite');
  assert.equal(sanitizeBrainModelId('gemini-2.5-flash'), 'gemini-2.5-flash');
  assert.equal(sanitizeBrainModelId('gemini-1.5-pro', 'gemini-4-hydrogen'), 'gemini-4-hydrogen');
  assert.equal(sanitizeBrainModelId('unknown-model', 'gemini-3.1-flash-lite'), 'gemini-3.1-flash-lite');
});

test('Track 1 Brain: silent autonomous free-will ticks suppress peer chatter, normalize freeU/freeV/mood/holdSec, and cap rolling memory at 10 turns', async () => {
  const registry = createAgentBrainRegistry();
  const updated = registry.updateProfile('invtry-hq', 'exec-aro', {
    modelId: 'gemini-2.5-flash',
    autonomyEnabled: true,
    personaPrompt: '품질과 UX 디테일을 챙기는 ARO.',
  });
  assert.equal(updated.modelId, 'gemini-2.5-flash');
  assert.equal(updated.autonomyEnabled, true);

  let callCount = 0;
  const mockGeminiClient = {
    models: {
      generateContent: async () => {
        callCount += 1;
        return {
          text: JSON.stringify({
            action: callCount % 2 === 1 ? 'FREE_ROAM' : 'APPROACH_PEER',
            targetZone: callCount % 2 === 1 ? 'random_floor' : 'peer',
            freeU: 0.48,
            freeV: 0.62,
            holdSec: 9,
            mood: 'reflective',
            targetPeerId: 'exec-cto',
            speech: `불필요한 말풍선 대사 #${callCount}`,
            thought: `스스로 공간 동선 점검 #${callCount}`,
            nextThinkSec: 20,
          }),
        };
      },
    },
  };

  for (let i = 0; i < 12; i += 1) {
    const res = await registry.thinkForAgent({
      tenantId: 'invtry-hq',
      agentId: 'exec-aro',
      peers: [
        { id: 'exec-ceo', nickname: 'Anchor', role: 'CEO', roomId: 'exec-suite', activity: 'SEATED', u: 0.55, v: 0.48 },
        { id: 'exec-cto', nickname: 'Forge', role: 'CTO', roomId: 'exec-suite', activity: 'SEATED', u: 0.6, v: 0.72 },
      ],
      geminiClient: mockGeminiClient,
    });
    assert.equal(res.ok, true);
    assert.equal(res.modelId, 'gemini-2.5-flash');
    // Autonomous free will must stay silent and never spawn unsolicited peer chatter
    assert.equal(res.decision?.speech, '');
    assert.equal(res.decision?.action, 'FREE_ROAM');
    assert.equal(res.decision?.freeU, 0.48);
    assert.equal(res.decision?.freeV, 0.62);
    assert.equal(res.decision?.holdSec, 9);
    assert.equal(res.decision?.mood, 'reflective');
  }

  const mem = registry.getMemory('invtry-hq', 'exec-aro');
  assert.equal(mem.length, 10);
  assert.match(mem[0].thought, /#12/);
  assert.equal(mem[0].speech, '');
});

test('Track 1 Free-Roam: sampleRandomWalkablePoint explores diverse walkable interior floor cells', () => {
  const grid = buildSuiteWalkmaskGrid();
  let seed = 1337;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const uniqueSpots = new Set<string>();

  for (let i = 0; i < 80; i += 1) {
    const pt = sampleRandomWalkablePoint(grid, rng);
    assert.equal(isGridCellWalkable(grid, pt.u, pt.v), true);
    assert.equal(pt.v >= 0.39 && pt.v <= 0.805, true);
    uniqueSpots.add(`${pt.u.toFixed(2)},${pt.v.toFixed(2)}`);
  }

  // Must produce wide spatial variety rather than cycling 3 canned waypoints
  assert.equal(uniqueSpots.size > 25, true);
});

test('Track 1 Free-Will: applyBrainDecisionToAgent and autonomous simulation run silently with zero speech bubbles or peer chatter', () => {
  const navGrids: MultiRoomNavGrids = {
    'exec-suite': buildSuiteWalkmaskGrid(),
    'boardroom-suite': buildBoardroomWalkmaskGrid(),
  };
  const agents = createInitialExecutiveAgents(42);
  const aro = agents.find((a) => a.bp.id === 'exec-aro')!;
  const logs: string[] = [];

  applyBrainDecisionToAgent(
    aro,
    agents,
    navGrids,
    {
      action: 'FREE_ROAM',
      targetZone: 'random_floor',
      freeU: 0.52,
      freeV: 0.61,
      holdSec: 8,
      mood: 'curious',
      speech: '무시되어야 하는 대사',
      thought: '장시간 착석 후 스스로 리프레시',
    },
    { pushLog: (nick, msg) => logs.push(`${nick}:${msg}`), curtainsClosed: false },
    { modelId: 'gemini-3.1-flash-lite' }
  );

  assert.equal(aro.activity, 'WALKING');
  assert.equal(aro.speech, null);
  assert.equal(aro.lastBrainModel, 'gemini-3.1-flash-lite');
  assert.equal(aro.lastBrainThought, '장시간 착석 후 스스로 리프레시');
  assert.equal(aro.path.length >= 2, true);
  assert.equal(logs.length >= 1, true);

  applyBrainDecisionToAgent(
    aro,
    agents,
    navGrids,
    {
      action: 'CURTAIN_TOGGLE',
      targetZone: 'window',
      thought: '야간이라 커튼을 닫아 조도를 맞추기',
    },
    { pushLog: (nick, msg) => logs.push(`${nick}:${msg}`), curtainsClosed: false }
  );
  assert.equal(aro.intent, 'CURTAIN_CLOSE');
  assert.equal(aro.speech, null);

  // Run 90 seconds of autonomous life simulation and ensure zero speech bubbles & zero PEER_CHAT
  let curtainsClosed = false;
  let peerSpokeCount = 0;
  let seed = 99;
  const rng = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < 450; i += 1) {
    stepExecutiveAutonomousLife(
      agents,
      navGrids,
      0.2,
      {
        weather: 'clear',
        solarHour: 14,
        curtainsClosed,
        setCurtainsClosed: (c) => {
          curtainsClosed = c;
        },
        pushLog: () => {},
        onPeerSpoke: () => {
          peerSpokeCount += 1;
        },
      },
      rng
    );
    for (const ag of agents) {
      assert.equal(ag.speech, null, `Agent ${ag.bp.id} must stay silent without speech bubbles`);
      assert.notEqual(ag.intent, 'PEER_CHAT', `Agent ${ag.bp.id} must not trigger unsolicited PEER_CHAT`);
    }
  }
  assert.equal(peerSpokeCount, 0);
});

test('Track 2 ChairEntity: 2-layer depth ordering brackets seated ARO & CTO and smoothly rolls out when standing', () => {
  const aroBp = EXEC_TRIUMVIRATE_BLUEPRINTS.find((b) => b.id === 'exec-aro')!;
  const ctoBp = EXEC_TRIUMVIRATE_BLUEPRINTS.find((b) => b.id === 'exec-cto')!;
  const ceoBp = EXEC_TRIUMVIRATE_BLUEPRINTS.find((b) => b.id === 'exec-ceo')!;

  // Backrest must render strictly IN FRONT of seated ARO & CTO, base strictly BEHIND
  assert.equal(EXEC_CHAIR_SPECS.aro.baseDepthV < aroBp.seatUV.v, true);
  assert.equal(EXEC_CHAIR_SPECS.aro.backrestDepthV! > aroBp.seatUV.v, true);
  assert.equal(EXEC_CHAIR_SPECS.cto.baseDepthV < ctoBp.seatUV.v, true);
  assert.equal(EXEC_CHAIR_SPECS.cto.backrestDepthV! > ctoBp.seatUV.v, true);
  // CEO faces camera so chair stays strictly behind Anchor
  assert.equal(EXEC_CHAIR_SPECS.ceo.baseDepthV < ceoBp.seatUV.v, true);
  assert.equal(EXEC_CHAIR_SPECS.ceo.backrestDepthV, null);

  const chairs = createInitialChairEntities();
  const agents = createInitialExecutiveAgents(7);
  const aro = agents.find((a) => a.bp.id === 'exec-aro')!;

  // Seated initially -> tucked neatly in
  updateChairEntities(chairs, agents, 0.2);
  assert.equal(chairs.aro.occupied, true);
  assert.equal(chairs.aro.pushOut, 0);
  assert.equal(chairs.aro.swivelRad, 0);

  // When ARO stands up and walks away -> chair rolls smoothly backward and swivels
  aro.activity = 'WALKING';
  for (let i = 0; i < 30; i += 1) {
    updateChairEntities(chairs, agents, 0.05);
  }
  assert.equal(chairs.aro.occupied, false);
  assert.equal(chairs.aro.pushOut > 0.95, true);
  assert.equal(Math.abs(chairs.aro.swivelRad) > 0.04, true);

  // When ARO sits back down -> chair glides neatly back under desk
  aro.activity = 'SEATED';
  for (let i = 0; i < 40; i += 1) {
    updateChairEntities(chairs, agents, 0.05);
  }
  assert.equal(chairs.aro.occupied, true);
  assert.equal(chairs.aro.pushOut, 0);
  assert.equal(chairs.aro.swivelRad, 0);
});

test('Track 1 AIN Talk: replyInAinTalk grounds executive reply in recent autonomous memory and surfaces missing API key transparently', async () => {
  const registry = createAgentBrainRegistry();

  // Seed one autonomous free-will memory turn for Anchor
  await registry.thinkForAgent({
    tenantId: 'invtry-hq',
    agentId: 'exec-ceo',
    geminiClient: {
      models: {
        generateContent: async () => ({
          text: JSON.stringify({
            action: 'WINDOW_GAZE',
            targetZone: 'window',
            thought: '야간 커튼 조도를 확인하고 내일 런칭 일정을 정리',
            speech: '',
            nextThinkSec: 25,
          }),
        }),
      },
    },
  });

  let capturedPrompt = '';
  const mockGeminiClient = {
    models: {
      generateContent: async (req: { contents?: string }) => {
        capturedPrompt = String(req?.contents || '');
        return {
          text: JSON.stringify({
            replyKo: '방금 창가에서 내일 런칭 일정을 정리하고 자리로 돌아왔습니다. 바로 확인하겠습니다.',
            replyEn: 'Just finished reviewing tomorrow launch milestones by the window. On it right away.',
          }),
        };
      },
    },
  };

  const reply = await registry.replyInAinTalk({
    tenantId: 'invtry-hq',
    roomId: 'ceo-dm',
    agentId: 'exec-ceo',
    brandName: 'iNVTRY',
    userMessage: '안녕 Anchor, 지금 뭐 하고 있어?',
    recentRoomMessages: [],
    integrations: {},
    lang: 'ko',
    geminiClient: mockGeminiClient,
  });

  assert.equal(reply.ok, true);
  assert.match(capturedPrompt, /런칭 일정/);
  assert.match(reply.replyKo || '', /런칭 일정/);
  assert.match(reply.replyEn || '', /launch milestones/i);

  // Reply must be appended to rolling memory
  const mem = registry.getMemory('invtry-hq', 'exec-ceo');
  assert.equal(mem[0].action, 'AIN_TALK_REPLY');

  // Without API key and without injected client, must fail transparently (never fake a reply)
  const prevGemini = process.env.GEMINI_API_KEY;
  const prevGoogle = process.env.GOOGLE_API_KEY;
  delete process.env.GEMINI_API_KEY;
  delete process.env.GOOGLE_API_KEY;
  try {
    const errRes = await registry.replyInAinTalk({
      tenantId: 'invtry-hq',
      roomId: 'ceo-dm',
      agentId: 'exec-ceo',
      userMessage: '테스트',
    });
    assert.equal(errRes.ok, false);
    assert.equal(errRes.code, 'GEMINI_API_KEY_MISSING');
  } finally {
    if (prevGemini !== undefined) process.env.GEMINI_API_KEY = prevGemini;
    if (prevGoogle !== undefined) process.env.GOOGLE_API_KEY = prevGoogle;
  }
});

