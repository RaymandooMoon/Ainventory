import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  buildGarmentLifeExport,
  buildGarmentLifeView,
} from '../../src/services/garmentLife.ts';
import {
  GUEST_DEVICE_OWNER_ID,
  setCurrentDeviceMemberId,
} from '../../src/services/deviceOwner.ts';
import {
  LAUNDRY_BASKET_EVENT,
  buildLaundryBasketStorageKey,
  buildWashIdempotencyKey,
  consumeLaundryCompletionNotice,
  formatLaundryCompletionSkipNotice,
  loadLaundryBasket,
  markLaundryItemsWashed,
  pushLaundryBasketToServer,
  syncLaundryBasketWithServer,
  toggleLaundryBasketItem,
} from '../../src/services/laundryBasketStore.ts';
import {
  apiFetch,
  flushPendingOfflineSync,
  setCookieSessionActive,
  setSampleDemoMode,
  setStoredToken,
} from '../../src/utils/api.ts';
import {
  applyOptimisticLocalMutation,
  enqueueOfflineMutation,
  flushOfflineQueue,
  getQueuedMutationCount,
  purgeAllLocalUserData,
  readCachedResponse,
  setOfflineUserScope,
} from '../../src/utils/offlineSync.ts';
import {
  GARMENT_REPAIR_OPENS_ON,
  isGarmentRepairOpen,
} from '../../src/shared/garmentLifePolicy.js';

describe('[UPM-CLOSET-09] garmentLife view builder and privacy-stripped export', () => {
  it('builds all five rows with complete data, owned days, receipt note, and cost per wear', () => {
    const view = buildGarmentLifeView({
      garment: {
        id: 42,
        name: '블랙 울 발마칸 코트',
        brand: 'HALVENNE',
        color_name: '블랙',
        fabric: 'Wool',
        price: 560000,
        purchase_date: '2024-11-10',
        purchase_store: '오프라인 매장',
        ownership_proof_method: 'receipt',
        created_at: '2025-01-01 00:00:00',
        wear_count: 28,
        status: 'active',
      },
      life: {
        garmentId: 42,
        events: [
          {
            id: 'evt-wash-1',
            kind: 'wash',
            eventDate: '2025-03-18',
            method: 'dry_clean',
            note: '',
            cost: null,
          },
          {
            id: 'evt-wash-2',
            kind: 'wash',
            eventDate: '2026-03-24',
            method: 'dry_clean',
            note: '',
            cost: null,
          },
          {
            id: 'evt-repair-1',
            kind: 'repair',
            eventDate: '2025-10-12',
            method: '',
            note: '소매 단추 보강',
            cost: 15000,
          },
        ],
        wear: { days: 28, firstDate: '2024-12-01', lastDate: '2026-12-20' },
        lastWashedDate: null,
      },
      todayKey: '2026-12-24',
      lang: 'ko',
    });

    assert.deepEqual(
      view.rows.map((r) => r.label),
      ['구매', '착용', '세탁', '수선', '넘겨주기']
    );
    assert.deepEqual(view.ownedDays, {
      days: 774,
      basis: 'purchase_date',
      label: '보유 774일',
    });

    assert.equal(view.purchase.hasReceipt, true);
    assert.equal(view.rows[0].dateText, '2024.11.10');
    assert.equal(view.rows[0].figureText, '560,000원');
    assert.match(view.rows[0].subText, /영수증 보관됨/);
    assert.match(view.rows[0].subText, /오프라인 매장/);

    assert.equal(view.wear.days, 28);
    assert.equal(view.wear.costPerWear, 20000);
    assert.equal(view.rows[1].figureText, '28일');
    assert.equal(view.rows[1].dateText, '최근 2026.12.20');
    assert.match(view.rows[1].subText, /1회당 20,000원 \(560,000 ÷ 28\)/);

    assert.equal(view.wash.count, 2);
    assert.equal(view.wash.items[0].eventDate, '2026-03-24');
    assert.equal(view.wash.items[1].eventDate, '2025-03-18');
    assert.equal(view.rows[2].figureText, '2회');

    assert.equal(view.repair.count, 1);
    assert.equal(view.repair.items[0].note, '소매 단추 보강');
    assert.equal(view.repair.items[0].cost, 15000);
    assert.equal(view.rows[3].figureText, '1회');

    assert.equal(view.rows[4].figureText, '아직 전');
    assert.equal(view.handover.isCurrent, true);
  });

  it('shows 기록 없음 for missing rows and leaves receipt text out when not attached', () => {
    const view = buildGarmentLifeView({
      garment: {
        id: 7,
        name: '기본 셔츠',
        price: 0,
        purchase_date: '',
        purchase_store: '',
        ownership_proof_method: 'live_camera',
        wear_count: 0,
        status: 'active',
      },
      life: {
        garmentId: 7,
        events: [],
        wear: { days: 0, firstDate: null, lastDate: null },
        lastWashedDate: null,
      },
      todayKey: '2026-12-24',
      lang: 'ko',
    });

    assert.equal(view.ownedDays, null);
    assert.equal(view.purchase.hasReceipt, false);
    assert.equal(view.rows[0].state, 'missing');
    assert.equal(view.rows[0].subText, '기록 없음');
    assert.doesNotMatch(view.rows[0].subText, /영수증 없음/);
    assert.equal(view.rows[1].subText, '기록 없음');
    assert.equal(view.rows[2].subText, '기록 없음');
    assert.equal(view.rows[3].subText, '기록 없음');
    assert.equal(view.rows[4].figureText, '아직 전');
  });

  it('falls back to created_at for owned days when purchase_date is missing, month-only, or in the future', () => {
    const monthOnly = buildGarmentLifeView({
      garment: {
        purchase_date: '2024-11',
        created_at: '2026-12-14 09:30:00',
        status: 'active',
      },
      life: { events: [], wear: { days: 0, firstDate: null, lastDate: null }, lastWashedDate: null },
      todayKey: '2026-12-24',
      lang: 'ko',
    });
    assert.deepEqual(monthOnly.ownedDays, {
      days: 10,
      basis: 'created_at',
      label: '앱에 등록한 지 10일',
    });
    assert.equal(monthOnly.purchase.displayDate, '2024.11');
    assert.equal(monthOnly.purchase.month, '2024-11');

    const futurePurchase = buildGarmentLifeView({
      garment: {
        purchase_date: '2026-12-25',
        created_at: '2026-12-20T01:00:00Z',
        status: 'active',
      },
      life: { events: [], wear: { days: 0, firstDate: null, lastDate: null }, lastWashedDate: null },
      todayKey: '2026-12-24',
      lang: 'ko',
    });
    assert.deepEqual(futurePurchase.ownedDays, {
      days: 4,
      basis: 'created_at',
      label: '앱에 등록한 지 4일',
    });
  });

  it('uses the higher undated wear_count in cost per wear and labels it clearly', () => {
    const view = buildGarmentLifeView({
      garment: {
        price: 560000,
        wear_count: 28,
        status: 'active',
      },
      life: {
        events: [],
        wear: { days: 10, firstDate: '2026-01-01', lastDate: '2026-12-01' },
        lastWashedDate: null,
      },
      todayKey: '2026-12-24',
      lang: 'ko',
    });

    assert.equal(view.wear.days, 10);
    assert.equal(view.wear.wearCount, 28);
    assert.equal(view.wear.undatedCountHigher, true);
    assert.equal(view.wear.effectiveCountForCpw, 28);
    assert.equal(view.wear.costPerWear, 20000);
    assert.ok(view.rows[1].extraLines.includes('날짜 없는 기록 포함 28회'));
    assert.match(view.rows[1].subText, /1회당 20,000원 \(560,000 ÷ 28.*날짜 없는 기록 포함/);

    const rounded = buildGarmentLifeView({
      garment: { price: 100000, wear_count: 3, status: 'active' },
      life: {
        events: [],
        wear: { days: 3, firstDate: '2026-12-01', lastDate: '2026-12-03' },
        lastWashedDate: null,
      },
      todayKey: '2026-12-24',
      lang: 'ko',
    });
    assert.equal(rounded.wear.costPerWear, 33333);
    assert.match(rounded.rows[1].subText, /\(100,000 ÷ 3\)/);
  });

  it('merges laundry basket lastWashedDate without double-counting matching event dates', () => {
    const sameDate = buildGarmentLifeView({
      garment: { status: 'active' },
      life: {
        events: [
          {
            id: 'evt-w1',
            kind: 'wash',
            eventDate: '2026-12-20',
            method: '',
          },
        ],
        wear: { days: 0, firstDate: null, lastDate: null },
        lastWashedDate: '2026-12-20',
      },
      todayKey: '2026-12-24',
      lang: 'ko',
    });
    assert.equal(sameDate.wash.count, 1);
    assert.equal(sameDate.wash.items.length, 1);
    assert.equal(sameDate.wash.items[0].source, 'event');

    const distinctDates = buildGarmentLifeView({
      garment: { status: 'active' },
      life: {
        events: [
          {
            id: 'evt-w2',
            kind: 'wash',
            eventDate: '2026-03-10',
            method: 'hand',
          },
        ],
        wear: { days: 0, firstDate: null, lastDate: null },
        lastWashedDate: '2026-12-22',
      },
      todayKey: '2026-12-24',
      lang: 'ko',
    });
    assert.equal(distinctDates.wash.count, 2);
    assert.equal(distinctDates.wash.items[0].source, 'basket');
    assert.equal(distinctDates.wash.items[0].eventDate, '2026-12-22');
    assert.equal(distinctDates.wash.items[0].methodLabel, '세탁 바구니에서 완료 표시');
    assert.equal(distinctDates.wash.items[0].deletable, false);
    assert.equal(distinctDates.wash.items[1].source, 'event');
    assert.equal(distinctDates.wash.items[1].methodLabel, '손세탁');
  });

  it('shows 읽지 못했어요 without zeros or 기록 없음 in failed state while keeping purchase data', () => {
    const failed = buildGarmentLifeView({
      garment: {
        purchase_date: '2025-05-01',
        price: 120000,
        wear_count: 14,
        status: 'sold',
      },
      life: null,
      todayKey: '2026-12-24',
      lang: 'ko',
    });

    assert.equal(failed.status, 'failed');
    assert.equal(failed.rows[0].figureText, '120,000원');
    for (const idx of [1, 2, 3]) {
      assert.equal(failed.rows[idx].state, 'failed');
      assert.equal(failed.rows[idx].subText, '읽지 못했어요');
      assert.equal(failed.rows[idx].figureText, '');
      assert.doesNotMatch(failed.rows[idx].subText, /0|기록 없음/);
    }
    assert.equal(failed.wear.days, null);
    assert.equal(failed.wash.count, null);
    assert.equal(failed.repair.count, null);
    assert.equal(failed.rows[4].figureText, '판매됨');
    assert.equal(failed.rows[4].dateText, '');
  });

  it('exports privacy-stripped summary leaving out note, store, day, closet, account, and ids', () => {
    const garment = {
      id: 987654,
      closet_owner: 'secret_closet_owner',
      name: '차콜 캐시미어 터틀넥',
      brand: 'HALVENNE',
      color_name: '차콜',
      fabric: 'Cashmere',
      price: 220000,
      purchase_date: '2025-11-19',
      purchase_store: '테헤란로 123 플래그십 스토어',
      memo: '개인 카드 1234 주문번호 ORD-5555',
      notes: '비밀 메모 내용',
      ownership_proof_method: 'receipt',
      status: 'donated',
    };
    const view = buildGarmentLifeView({
      garment,
      life: {
        garmentId: 987654,
        events: [
          {
            id: 'evt-secret-uuid-999',
            kind: 'wash',
            eventDate: '2026-01-12',
            method: 'dry_clean',
            note: '단골 세탁소 연락처',
          },
          {
            id: 'evt-secret-repair-888',
            kind: 'repair',
            eventDate: '2026-02-05',
            method: '',
            note: '김사장님 수선 메모',
            cost: 12000,
          },
        ],
        wear: { days: 12, firstDate: '2025-11-25', lastDate: '2026-12-01' },
        lastWashedDate: null,
      },
      todayKey: '2026-12-24',
      lang: 'ko',
    });

    assert.equal(view.rows[4].figureText, '기부됨');
    assert.equal(view.rows[4].dateText, '');

    const text = buildGarmentLifeExport(view, garment, 'ko');
    assert.match(text, /차콜 캐시미어 터틀넥/);
    assert.match(text, /HALVENNE/);
    assert.match(text, /차콜/);
    assert.match(text, /캐시미어/);
    assert.match(text, /2025-11 구매/);
    assert.doesNotMatch(text, /2025-11-19/);
    assert.match(text, /220,000원/);
    assert.match(text, /착용 12일/);
    assert.match(text, /세탁 1회/);
    assert.match(text, /수선 1회/);

    for (const forbidden of [
      '테헤란로',
      '플래그십',
      '개인 카드',
      'ORD-5555',
      '비밀 메모',
      '김사장님',
      '단골 세탁소',
      'secret_closet_owner',
      '987654',
      'evt-secret-uuid-999',
      'evt-secret-repair-888',
    ]) {
      assert.equal(text.includes(forbidden), false, `Export leaked: ${forbidden}`);
    }
  });
});

it('says dates are missing instead of zero days when only a count exists', () => {
  const view = buildGarmentLifeView({
    garment: { id: 1, name: '코트', price: 1_400_000, wear_count: 14, created_at: '2026-12-24T01:00:00Z', status: 'active' } as never,
    life: { garmentId: 1, events: [], wear: { days: 0, firstDate: null, lastDate: null }, lastWashedDate: null } as never,
    todayKey: '2026-12-24',
    lang: 'ko',
  });
  const text = JSON.stringify(view.rows[1]);
  assert.match(text, /14회 · 날짜는 기록되지 않았어요/);
  assert.match(text, /1회당 100,000원/);
  assert.doesNotMatch(JSON.stringify(view), /0일/);
});

it('shows undated wording only when wear_count exceeds logs and keeps days as the main number', () => {
  const sameAsLogs = buildGarmentLifeView({
    garment: { price: 100000, wear_count: 5, status: 'active' },
    life: {
      events: [],
      wear: { days: 3, logs: 5, firstDate: '2026-12-01', lastDate: '2026-12-03' },
      lastWashedDate: null,
    },
    todayKey: '2026-12-24',
    lang: 'ko',
  });
  assert.equal(sameAsLogs.wear.days, 3);
  assert.equal(sameAsLogs.wear.logs, 5);
  assert.equal(sameAsLogs.wear.undatedCountHigher, false);
  assert.equal(sameAsLogs.wear.effectiveCountForCpw, 5);
  assert.equal(sameAsLogs.wear.costPerWear, 20000);
  assert.equal(sameAsLogs.rows[1].figureText, '3일');
  assert.deepEqual(sameAsLogs.rows[1].extraLines, []);
  assert.doesNotMatch(sameAsLogs.rows[1].subText, /날짜 없는 기록 포함/);

  const higherThanLogs = buildGarmentLifeView({
    garment: { price: 140000, wear_count: 7, status: 'active' },
    life: {
      events: [],
      wear: { days: 3, logs: 5, firstDate: '2026-12-01', lastDate: '2026-12-03' },
      lastWashedDate: null,
    },
    todayKey: '2026-12-24',
    lang: 'ko',
  });
  assert.equal(higherThanLogs.wear.undatedCountHigher, true);
  assert.equal(higherThanLogs.wear.effectiveCountForCpw, 7);
  assert.equal(higherThanLogs.wear.costPerWear, 20000);
  assert.equal(higherThanLogs.rows[1].figureText, '3일');
  assert.ok(higherThanLogs.rows[1].extraLines.includes('날짜 없는 기록 포함 7회'));

  const logsHigherThanWearCount = buildGarmentLifeView({
    garment: { price: 120000, wear_count: 2, status: 'active' },
    life: {
      events: [],
      wear: { days: 3, logs: 6, firstDate: '2026-12-01', lastDate: '2026-12-03' },
      lastWashedDate: null,
    },
    todayKey: '2026-12-24',
    lang: 'ko',
  });
  assert.equal(logsHigherThanWearCount.wear.undatedCountHigher, false);
  assert.equal(logsHigherThanWearCount.wear.effectiveCountForCpw, 6);
  assert.equal(logsHigherThanWearCount.wear.costPerWear, 20000);
  assert.equal(logsHigherThanWearCount.rows[1].figureText, '3일');
});

it('omits name, brand, color, and material in export text when includeNameAndBrand is false', () => {
  const garment = {
    name: '홍길동 010-1234-5678 주문 ORD-999 캐시미어 니트',
    brand: 'HALVENNE',
    color_name: '차콜',
    fabric: 'Cashmere',
    price: 220000,
    purchase_date: '2025-11-19',
    status: 'active',
  };
  const view = buildGarmentLifeView({
    garment,
    life: {
      events: [
        {
          id: 'evt-note-1',
          kind: 'repair',
          eventDate: '2026-12-03',
          note: '절대 내보내지 않을 수선 메모',
          cost: 35000,
        },
      ],
      wear: { days: 4, logs: 4, firstDate: '2026-12-01', lastDate: '2026-12-04' },
      lastWashedDate: null,
    },
    todayKey: '2026-12-24',
    lang: 'ko',
  });
  const withoutDetails = buildGarmentLifeExport(view, garment, 'ko', {
    includeNameAndBrand: false,
  });
  assert.equal(withoutDetails.includes('010-1234-5678'), false);
  assert.equal(withoutDetails.includes('ORD-999'), false);
  assert.equal(withoutDetails.includes('HALVENNE'), false);
  assert.equal(withoutDetails.includes('차콜'), false);
  assert.equal(withoutDetails.includes('캐시미어'), false);
  assert.equal(withoutDetails.includes('절대 내보내지 않을 수선 메모'), false);
  assert.equal(withoutDetails.includes('35,000'), false);
  assert.match(withoutDetails, /2025-11 구매/);
  assert.match(withoutDetails, /220,000원/);
  assert.match(withoutDetails, /착용 4일/);
  assert.match(withoutDetails, /수선 1회/);
});

it('drops note and cost for mine:false events and keeps honest sharing preview copy', () => {
  const view = buildGarmentLifeView({
    garment: { id: 10, name: '울 코트', status: 'active' },
    life: {
      events: [
        {
          id: 'evt-other-wash',
          kind: 'wash',
          eventDate: '2026-12-20',
          method: 'dry_clean',
          note: '타인 세탁 메모',
          cost: 15000,
          mine: false,
        },
        {
          id: 'evt-other-repair',
          kind: 'repair',
          eventDate: '2026-12-21',
          method: '',
          note: '타인 수선 메모',
          cost: 25000,
          mine: false,
        },
      ],
      wear: { days: 0, firstDate: null, lastDate: null },
      lastWashedDate: null,
    },
    todayKey: '2026-12-24',
    lang: 'ko',
  });
  assert.equal(view.wash.items[0].mine, false);
  assert.equal(view.wash.items[0].note, '');
  assert.equal(view.wash.items[0].cost, null);
  assert.equal(view.wash.items[0].methodLabel, '드라이클리닝');
  assert.equal(view.repair.items[0].mine, false);
  assert.equal(view.repair.items[0].note, '');
  assert.equal(view.repair.items[0].cost, null);
  assert.equal(view.rows[3].subText.includes('타인 수선 메모'), false);
  assert.equal(view.rows[3].subText.includes('25,000'), false);

  const root = path.resolve(import.meta.dirname, '..', '..');
  const sheetSrc = fs.readFileSync(
    path.join(root, 'src/components/life/GarmentLifeSheet.tsx'),
    'utf8'
  );
  const serviceSrc = fs.readFileSync(path.join(root, 'src/services/garmentLife.ts'), 'utf8');
  for (const forbidden of [
    '개인정보 제외',
    'personal data removed',
    'Private details excluded',
    'privacy-stripped',
  ]) {
    assert.equal(sheetSrc.includes(forbidden), false, `GarmentLifeSheet leaked: ${forbidden}`);
    assert.equal(serviceSrc.includes(forbidden), false, `garmentLife.ts leaked: ${forbidden}`);
  }
  assert.ok(sheetSrc.includes('이름, 브랜드, 색상, 소재 넣기'));
  assert.ok(sheetSrc.includes('Include name, brand, color and material'));
  assert.ok(sheetSrc.includes('구매 가격은 들어가요.'));
  assert.ok(sheetSrc.includes('Purchase price is included.'));
});

it('checks repair opening date and builds per-completion wash idempotency keys', () => {
  assert.equal(GARMENT_REPAIR_OPENS_ON, '2027-01-25');
  assert.equal(isGarmentRepairOpen('2027-01-24'), false);
  assert.equal(isGarmentRepairOpen('2027-01-25'), true);
  assert.equal(isGarmentRepairOpen('2027-01-26'), true);

  const keyA = buildWashIdempotencyKey(12, '2026-12-24', 'mut_completion_one');
  const keyARetry = buildWashIdempotencyKey(12, '2026-12-24', 'mut_completion_one');
  const keyB = buildWashIdempotencyKey(12, '2026-12-24', 'mut_completion_two');
  assert.equal(keyA, 'wash:12:2026-12-24:mut_completion_one');
  assert.equal(keyA, keyARetry);
  assert.notEqual(keyA, keyB);
  assert.match(keyA, /^[A-Za-z0-9_.:-]{8,128}$/);
});

function createLaundryTestStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    getItem(key: string) {
      return map.has(key) ? (map.get(key) ?? null) : null;
    },
    setItem(key: string, value: string) {
      map.set(key, String(value));
    },
    removeItem(key: string) {
      map.delete(key);
    },
    clear() {
      map.clear();
    },
  };
}

function withLaundryGlobals(fn: (storage: Storage) => Promise<void> | void) {
  return async () => {
    const prevLocalStorage = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    const prevWindow = Object.getOwnPropertyDescriptor(globalThis, 'window');
    const storage = createLaundryTestStorage();
    Object.defineProperty(globalThis, 'localStorage', {
      value: storage,
      configurable: true,
      writable: true,
    });
    Object.defineProperty(globalThis, 'window', {
      value: {
        localStorage: storage,
        dispatchEvent: () => true,
        addEventListener: () => {},
        removeEventListener: () => {},
      },
      configurable: true,
      writable: true,
    });
    setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
    setOfflineUserScope(null);
    try {
      await fn(storage);
    } finally {
      await purgeAllLocalUserData();
      setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
      setOfflineUserScope(null);
      if (prevLocalStorage) {
        Object.defineProperty(globalThis, 'localStorage', prevLocalStorage);
      } else {
        delete (globalThis as Record<string, unknown>).localStorage;
      }
      if (prevWindow) {
        Object.defineProperty(globalThis, 'window', prevWindow);
      } else {
        delete (globalThis as Record<string, unknown>).window;
      }
    }
  };
}

describe('laundryBasketStore per-member and per-closet completion isolation', () => {
  it(
    'isolates pending completions and versions across two closets',
    withLaundryGlobals(async () => {
      setCurrentDeviceMemberId(101);
      assert.notEqual(
        buildLaundryBasketStorageKey('closet_a'),
        buildLaundryBasketStorageKey('closet_b')
      );

      markLaundryItemsWashed(
        [10],
        [{ id: 'comp_closet_a', washDate: '2026-12-20', garmentIds: [10] }],
        'closet_a'
      );
      markLaundryItemsWashed(
        [20],
        [{ id: 'comp_closet_b', washDate: '2026-12-21', garmentIds: [20] }],
        'closet_b'
      );

      const sentPayloads: Array<Record<string, unknown>> = [];
      const fetcher = async (_path: string, init?: RequestInit) => {
        const body = JSON.parse(String(init?.body || '{}')) as Record<string, unknown>;
        sentPayloads.push(body);
        const closet = String(body.closet_owner || '');
        const version = closet === 'closet_a' ? 3 : 7;
        return {
          ok: true,
          basket: {
            garmentIds: [],
            lastWashedByGarmentId: {},
            version,
            initialized: true,
          },
          completions:
            closet === 'closet_a' ? [{ id: 'comp_closet_a', status: 'saved' }] : [],
        };
      };

      const resA = await pushLaundryBasketToServer('closet_a', loadLaundryBasket('closet_a'), fetcher);
      assert.equal(resA.ok, true);
      assert.equal(sentPayloads.length, 1);
      assert.equal(sentPayloads[0].closet_owner, 'closet_a');
      assert.deepEqual(
        (sentPayloads[0].completions as Array<{ id: string }>).map((c) => c.id),
        ['comp_closet_a']
      );
      assert.equal(loadLaundryBasket('closet_a').version, 3);
      assert.equal(loadLaundryBasket('closet_a').completions, undefined);
      // Closet B stays completely untouched.
      assert.deepEqual(
        (loadLaundryBasket('closet_b').completions || []).map((c) => c.id),
        ['comp_closet_b']
      );
      assert.equal(loadLaundryBasket('closet_b').version, undefined);

      // Answer without comp_closet_b keeps it pending while storing closet_b's version.
      const resB = await pushLaundryBasketToServer('closet_b', loadLaundryBasket('closet_b'), fetcher);
      assert.equal(resB.ok, true);
      assert.deepEqual(
        (sentPayloads[1].completions as Array<{ id: string }>).map((c) => c.id),
        ['comp_closet_b']
      );
      assert.equal(loadLaundryBasket('closet_b').version, 7);
      assert.deepEqual(
        (loadLaundryBasket('closet_b').completions || []).map((c) => c.id),
        ['comp_closet_b']
      );
    })
  );

  it(
    'isolates pending completions and offline queue when switching members on the same device',
    withLaundryGlobals(async () => {
      setCurrentDeviceMemberId(101);
      setOfflineUserScope('scope-101');
      markLaundryItemsWashed(
        [10],
        [{ id: 'comp_m101', washDate: '2026-12-20', garmentIds: [10] }],
        'closet_shared'
      );
      await enqueueOfflineMutation({
        path: '/laundry-basket',
        method: 'PUT',
        body: {
          closet_owner: 'closet_shared',
          garmentIds: [],
          lastWashedByGarmentId: { '10': '2026-12-20' },
          baseVersion: 1,
          completions: [{ id: 'comp_m101', washDate: '2026-12-20', garmentIds: [10] }],
        },
      });

      // Switch to member 202 on the same device.
      setCurrentDeviceMemberId(202);
      setOfflineUserScope('scope-202');
      assert.equal(loadLaundryBasket('closet_shared').completions, undefined);
      assert.equal(await getQueuedMutationCount(), 0);

      const m202Calls: Array<Record<string, unknown>> = [];
      const flushedAs202 = await flushOfflineQueue(async (_path, opts) => {
        m202Calls.push(JSON.parse(String(opts.body || '{}')) as Record<string, unknown>);
        return { ok: true };
      });
      assert.equal(flushedAs202, 0);
      assert.equal(m202Calls.length, 0);

      await pushLaundryBasketToServer(
        'closet_shared',
        loadLaundryBasket('closet_shared'),
        async (_path, init) => {
          m202Calls.push(JSON.parse(String(init?.body || '{}')) as Record<string, unknown>);
          return {
            ok: true,
            basket: { garmentIds: [], lastWashedByGarmentId: {}, version: 2, initialized: true },
            completions: [],
          };
        }
      );
      assert.equal(m202Calls.length, 1);
      assert.equal(m202Calls[0].completions, undefined);

      // Switch back to member 101: completion and queue entry are intact.
      setCurrentDeviceMemberId(101);
      setOfflineUserScope('scope-101');
      assert.deepEqual(
        (loadLaundryBasket('closet_shared').completions || []).map((c) => c.id),
        ['comp_m101']
      );
      assert.equal(await getQueuedMutationCount(), 1);

      // Flushing with an answer that omits comp_m101 keeps it queued and pending.
      const firstFlush = await flushOfflineQueue(async () => ({
        ok: true,
        basket: { garmentIds: [], lastWashedByGarmentId: { '10': '2026-12-20' }, version: 2, initialized: true },
      }));
      assert.equal(firstFlush, 0);
      assert.equal(await getQueuedMutationCount(), 1);
      assert.deepEqual(
        (loadLaundryBasket('closet_shared').completions || []).map((c) => c.id),
        ['comp_m101']
      );

      // Flushing with confirmation removes it from both queue and local pending list.
      const secondFlush = await flushOfflineQueue(async () => ({
        ok: true,
        basket: { garmentIds: [], lastWashedByGarmentId: { '10': '2026-12-20' }, version: 3, initialized: true },
        completions: [{ id: 'comp_m101', status: 'saved' }],
      }));
      assert.equal(secondFlush, 1);
      assert.equal(await getQueuedMutationCount(), 0);
      assert.equal(loadLaundryBasket('closet_shared').completions, undefined);
    })
  );

  it(
    'removes only completion ids confirmed as saved or rejected',
    withLaundryGlobals(async () => {
      setCurrentDeviceMemberId(101);
      markLaundryItemsWashed(
        [1, 2, 3],
        [
          { id: 'c_saved', washDate: '2026-12-20', garmentIds: [1] },
          { id: 'c_rejected', washDate: '2026-12-20', garmentIds: [2] },
          { id: 'c_missing', washDate: '2026-12-20', garmentIds: [3] },
        ],
        'closet_a'
      );

      const res = await pushLaundryBasketToServer(
        'closet_a',
        loadLaundryBasket('closet_a'),
        async () => ({
          ok: true,
          basket: { garmentIds: [], lastWashedByGarmentId: {}, version: 2, initialized: true },
          completions: [
            { id: 'c_saved', status: 'saved' },
            { id: 'c_rejected', status: 'rejected', reason: 'HISTORY_FULL', skippedGarmentIds: [2] },
            { id: 'c_missing', status: 'pending' },
          ],
        })
      );
      assert.equal(res.ok, true);
      assert.deepEqual(
        (loadLaundryBasket('closet_a').completions || []).map((c) => c.id),
        ['c_missing']
      );
      assert.deepEqual(
        (res.completions || []).map((r) => ({ id: r.id, status: r.status })),
        [
          { id: 'c_saved', status: 'saved' },
          { id: 'c_rejected', status: 'rejected' },
        ]
      );
    })
  );

  it(
    'loads old stored basket state without sending legacy completions or version',
    withLaundryGlobals(async (storage) => {
      setCurrentDeviceMemberId(101);
      storage.setItem(
        'ainventory_laundry_basket_v1',
        JSON.stringify({
          garmentIds: [11, 22],
          lastWashedByGarmentId: { '11': '2026-12-19' },
          version: 9,
          initialized: true,
          completions: [{ id: 'legacy_comp', washDate: '2026-12-19', garmentIds: [11] }],
        })
      );

      const loaded = loadLaundryBasket('closet_a');
      assert.deepEqual(loaded.garmentIds, [11, 22]);
      assert.deepEqual(loaded.lastWashedByGarmentId, { '11': '2026-12-19' });
      assert.equal(loaded.completions, undefined);
      assert.equal(loaded.version, undefined);

      const putBodies: Array<Record<string, unknown>> = [];
      await syncLaundryBasketWithServer('closet_a', async (reqPath, init) => {
        if (init?.method === 'PUT') {
          putBodies.push(JSON.parse(String(init.body || '{}')) as Record<string, unknown>);
          return {
            ok: true,
            basket: {
              garmentIds: [11, 22],
              lastWashedByGarmentId: { '11': '2026-12-19' },
              version: 1,
              initialized: true,
            },
            completions: [],
          };
        }
        assert.match(reqPath, /^\/laundry-basket\?closet=closet_a$/);
        return {
          basket: {
            garmentIds: [],
            lastWashedByGarmentId: {},
            version: 0,
            initialized: false,
          },
        };
      });
      assert.equal(putBodies.length, 1);
      assert.equal(putBodies[0].completions, undefined);
      assert.equal(putBodies[0].baseVersion, 0);
    })
  );

  it(
    'records a HISTORY_FULL notice on queue flush, dispatches change event, shows it once, and leaves no notice when all saved',
    withLaundryGlobals(async () => {
      setCurrentDeviceMemberId(101);
      setOfflineUserScope('scope-101');
      const events: CustomEvent[] = [];
      const shownToasts: string[] = [];
      const prevDispatch = window.dispatchEvent;
      window.dispatchEvent = (ev: Event) => {
        if (ev.type === LAUNDRY_BASKET_EVENT) {
          events.push(ev as CustomEvent);
        }
        return prevDispatch.call(window, ev);
      };

      const comp = { id: 'c_full_flush', washDate: '2026-12-24', garmentIds: [11] };
      markLaundryItemsWashed([11], comp, 'closet_a');
      await enqueueOfflineMutation({
        path: '/laundry-basket',
        method: 'PUT',
        body: {
          closet_owner: 'closet_a',
          garmentIds: [],
          lastWashedByGarmentId: { '11': '2026-12-24' },
          baseVersion: 1,
          completions: [comp],
        },
      });
      events.length = 0;

      const flushed = await flushOfflineQueue(async () => ({
        ok: true,
        basket: {
          garmentIds: [],
          lastWashedByGarmentId: { '11': '2026-12-24' },
          version: 2,
          initialized: true,
        },
        completions: [{ id: 'c_full_flush', status: 'rejected', reason: 'HISTORY_FULL', skippedGarmentIds: [11] }],
      }));
      assert.equal(flushed, 1);
      assert.equal(events.length, 1);
      assert.equal(events[0].detail.closetKey, 'closet_a');
      assert.equal(events[0].detail.memberId, '101');
      // Reloading before showing still retains the notice for this member and closet only.
      assert.deepEqual(loadLaundryBasket('closet_a', 101).completionNotice, {
        historyFullCount: 1,
        noAccessCount: 0,
      });
      assert.equal(loadLaundryBasket('closet_b', 101).completionNotice, undefined);
      assert.equal(loadLaundryBasket('closet_a', 202).completionNotice, undefined);

      // Showing once consumes and clears it.
      const firstNotice = consumeLaundryCompletionNotice('closet_a', 101);
      const firstMsgKo = formatLaundryCompletionSkipNotice(firstNotice, 'ko');
      const firstMsgEn = formatLaundryCompletionSkipNotice(firstNotice, 'en');
      if (firstMsgKo) shownToasts.push(firstMsgKo);
      assert.deepEqual(shownToasts, [
        '세탁 바구니는 저장했어요. 기록이 가득 찬 옷 1벌은 세탁 기록에 남기지 못했어요.',
      ]);
      assert.equal(
        firstMsgEn,
        'Basket saved. 1 garment has a full history, so its wash was not recorded.'
      );
      assert.equal(loadLaundryBasket('closet_a', 101).completionNotice, undefined);
      assert.equal(consumeLaundryCompletionNotice('closet_a', 101), null);

      // When everything is saved, no notice is stored.
      const savedComp = { id: 'c_all_saved', washDate: '2026-12-24', garmentIds: [12] };
      markLaundryItemsWashed([12], savedComp, 'closet_a');
      await enqueueOfflineMutation({
        path: '/laundry-basket',
        method: 'PUT',
        body: {
          closet_owner: 'closet_a',
          garmentIds: [],
          lastWashedByGarmentId: { '12': '2026-12-24' },
          baseVersion: 2,
          completions: [savedComp],
        },
      });
      const flushedSaved = await flushOfflineQueue(async () => ({
        ok: true,
        basket: {
          garmentIds: [],
          lastWashedByGarmentId: { '12': '2026-12-24' },
          version: 3,
          initialized: true,
        },
        completions: [{ id: 'c_all_saved', status: 'saved' }],
      }));
      assert.equal(flushedSaved, 1);
      assert.equal(loadLaundryBasket('closet_a', 101).completionNotice, undefined);
    })
  );

  it(
    'records the exact skipped count for a partial save on queue flush and reconnect sync',
    withLaundryGlobals(async () => {
      setCurrentDeviceMemberId(101);
      setOfflineUserScope('scope-101');
      const comp = { id: 'c_partial_flush', washDate: '2026-12-24', garmentIds: [1, 2, 3] };
      markLaundryItemsWashed([1, 2, 3], comp, 'closet_a');
      await enqueueOfflineMutation({
        path: '/laundry-basket',
        method: 'PUT',
        body: {
          closet_owner: 'closet_a',
          garmentIds: [],
          lastWashedByGarmentId: { '1': '2026-12-24', '2': '2026-12-24', '3': '2026-12-24' },
          baseVersion: 1,
          completions: [comp],
        },
      });

      await flushOfflineQueue(async () => ({
        ok: true,
        basket: {
          garmentIds: [],
          lastWashedByGarmentId: { '1': '2026-12-24' },
          version: 2,
          initialized: true,
        },
        completions: [
          {
            id: 'c_partial_flush',
            status: 'saved',
            reason: 'HISTORY_FULL',
            skippedGarmentIds: [2, 3],
          },
        ],
      }));
      const flushNotice = consumeLaundryCompletionNotice('closet_a', 101);
      assert.deepEqual(flushNotice, { historyFullCount: 2, noAccessCount: 0 });
      assert.equal(
        formatLaundryCompletionSkipNotice(flushNotice, 'ko'),
        '세탁 바구니는 저장했어요. 기록이 가득 찬 옷 2벌은 세탁 기록에 남기지 못했어요.'
      );
      assert.equal(loadLaundryBasket('closet_a', 101).completionNotice, undefined);

      // Reconnect sync with mixed reasons reports both counts accurately.
      const mixedComp = { id: 'c_partial_sync', washDate: '2026-12-24', garmentIds: [4, 5, 6] };
      markLaundryItemsWashed([4, 5, 6], mixedComp, 'closet_a');
      await syncLaundryBasketWithServer('closet_a', async (_reqPath, init) => {
        if (!init?.method || init.method === 'GET') {
          return {
            ok: true,
            basket: { garmentIds: [4, 5, 6], lastWashedByGarmentId: {}, version: 2, initialized: true },
          };
        }
        return {
          ok: true,
          basket: {
            garmentIds: [],
            lastWashedByGarmentId: { '4': '2026-12-24', '5': '2026-12-24', '6': '2026-12-24' },
            version: 3,
            initialized: true,
          },
          completions: [
            {
              id: 'c_partial_sync',
              status: 'saved',
              reason: 'HISTORY_FULL',
              skippedGarmentIds: [5, 6],
              historyFullGarmentIds: [5],
              noAccessGarmentIds: [6],
            },
          ],
        };
      });
      const syncNotice = consumeLaundryCompletionNotice('closet_a', 101);
      assert.deepEqual(syncNotice, { historyFullCount: 1, noAccessCount: 1 });
      assert.equal(
        formatLaundryCompletionSkipNotice(syncNotice, 'ko'),
        '세탁 바구니는 저장했어요. 기록이 가득 찬 옷 1벌, 이 옷장에 없는 옷 1벌은 세탁 기록에 남기지 못했어요.'
      );
      assert.equal(loadLaundryBasket('closet_a', 101).completionNotice, undefined);
    })
  );

  it(
    'applies pending completions onto the remote basket after a version conflict and keeps the later wash date',
    withLaundryGlobals(async () => {
      setCurrentDeviceMemberId(101);
      const pendingComp = { id: 'c_conflict_pending', washDate: '2026-12-24', garmentIds: [10, 30] };
      markLaundryItemsWashed([10, 30], pendingComp, 'closet_a');

      const remoteBasket = {
        garmentIds: [10, 20, 30],
        lastWashedByGarmentId: {
          '10': '2026-12-20',
          '30': '2026-12-25',
        },
        version: 4,
        initialized: true,
      };
      const conflictRes = await pushLaundryBasketToServer(
        'closet_a',
        loadLaundryBasket('closet_a'),
        async () => {
          const err = new Error('conflict') as Error & {
            status?: number;
            data?: { basket?: Record<string, unknown> };
          };
          err.status = 409;
          err.data = { basket: remoteBasket };
          throw err;
        }
      );
      assert.equal(conflictRes.ok, false);
      assert.equal(conflictRes.conflict, true);
      assert.deepEqual(conflictRes.state.garmentIds, [20]);
      assert.deepEqual(conflictRes.state.lastWashedByGarmentId, {
        '10': '2026-12-24',
        '30': '2026-12-25',
      });

      const putBodies: Array<Record<string, unknown>> = [];
      const synced = await syncLaundryBasketWithServer('closet_a', async (_reqPath, init) => {
        if (!init?.method || init.method === 'GET') {
          return { ok: true, basket: remoteBasket };
        }
        const body = JSON.parse(String(init.body || '{}')) as Record<string, unknown>;
        putBodies.push(body);
        return {
          ok: true,
          basket: {
            garmentIds: body.garmentIds,
            lastWashedByGarmentId: body.lastWashedByGarmentId,
            version: 5,
            initialized: true,
          },
          completions: [{ id: pendingComp.id, status: 'saved' }],
        };
      });
      assert.equal(putBodies.length, 1);
      assert.equal(putBodies[0].baseVersion, 4);
      assert.deepEqual(putBodies[0].garmentIds, [20]);
      assert.deepEqual(putBodies[0].lastWashedByGarmentId, {
        '10': '2026-12-24',
        '30': '2026-12-25',
      });
      assert.equal(synced.completions, undefined);
      assert.equal(synced.completionNotice, undefined);
    })
  );

  it(
    'does not remove a garment added again once its completion is confirmed',
    withLaundryGlobals(async () => {
      setCurrentDeviceMemberId(101);
      setOfflineUserScope('scope-101');
      const confirmedComp = { id: 'c_confirmed_readded', washDate: '2026-12-24', garmentIds: [10] };
      markLaundryItemsWashed([10], confirmedComp, 'closet_a');
      await enqueueOfflineMutation({
        path: '/laundry-basket',
        method: 'PUT',
        body: {
          closet_owner: 'closet_a',
          garmentIds: [],
          lastWashedByGarmentId: { '10': '2026-12-24' },
          baseVersion: 1,
          completions: [confirmedComp],
        },
      });

      await flushOfflineQueue(async () => ({
        ok: true,
        basket: {
          garmentIds: [10, 20],
          lastWashedByGarmentId: { '10': '2026-12-24' },
          version: 3,
          initialized: true,
        },
        completions: [{ id: 'c_confirmed_readded', status: 'saved' }],
      }));
      const afterFlush = loadLaundryBasket('closet_a', 101);
      assert.deepEqual(afterFlush.garmentIds, [10, 20]);
      assert.equal(afterFlush.completions, undefined);

      // When one completion is confirmed and another is still pending, only the pending one is applied.
      const cDone = { id: 'c_done_keep', washDate: '2026-12-24', garmentIds: [10] };
      const cStillPending = { id: 'c_still_pending', washDate: '2026-12-24', garmentIds: [30] };
      markLaundryItemsWashed([10, 30], [cDone, cStillPending], 'closet_a');
      const pushRes = await pushLaundryBasketToServer(
        'closet_a',
        loadLaundryBasket('closet_a', 101),
        async () => ({
          ok: true,
          basket: {
            garmentIds: [10, 20, 30],
            lastWashedByGarmentId: { '10': '2026-12-24' },
            version: 4,
            initialized: true,
          },
          completions: [{ id: 'c_done_keep', status: 'saved' }],
        })
      );
      assert.equal(pushRes.ok, true);
      assert.deepEqual(pushRes.state.garmentIds, [10, 20]);
      assert.equal(pushRes.state.lastWashedByGarmentId['30'], '2026-12-24');
      assert.deepEqual(
        (pushRes.state.completions || []).map((c) => c.id),
        ['c_still_pending']
      );
    })
  );

  it(
    'records a HISTORY_FULL notice when an add-garment push carries an older pending completion',
    withLaundryGlobals(async () => {
      setCurrentDeviceMemberId(101);
      const olderComp = { id: 'c_old_full', washDate: '2026-12-20', garmentIds: [10] };
      markLaundryItemsWashed([10], olderComp, 'closet_a');
      const { state, added } = toggleLaundryBasketItem(20, 'closet_a');
      assert.equal(added, true);
      assert.deepEqual(state.garmentIds, [20]);

      const sentBodies: Array<Record<string, unknown>> = [];
      const res = await pushLaundryBasketToServer('closet_a', state, async (_path, init) => {
        sentBodies.push(JSON.parse(String(init?.body || '{}')) as Record<string, unknown>);
        return {
          ok: true,
          basket: {
            garmentIds: [20],
            lastWashedByGarmentId: { '10': '2026-12-20' },
            version: 2,
            initialized: true,
          },
          completions: [
            { id: olderComp.id, status: 'rejected', reason: 'HISTORY_FULL', skippedGarmentIds: [10] },
          ],
        };
      });

      assert.equal(res.ok, true);
      assert.equal(sentBodies.length, 1);
      assert.deepEqual(
        (sentBodies[0].completions as Array<{ id: string }>).map((c) => c.id),
        [olderComp.id]
      );
      assert.equal(loadLaundryBasket('closet_a', 101).completions, undefined);
      assert.deepEqual(loadLaundryBasket('closet_a', 101).completionNotice, {
        historyFullCount: 1,
        noAccessCount: 0,
      });
      assert.deepEqual(consumeLaundryCompletionNotice('closet_a', 101), {
        historyFullCount: 1,
        noAccessCount: 0,
      });
      assert.equal(consumeLaundryCompletionNotice('closet_a', 101), null);
    })
  );

  it(
    'counts only the older rejected completion in the persisted notice when caller handles its new one',
    withLaundryGlobals(async () => {
      setCurrentDeviceMemberId(101);
      const olderComp = { id: 'c_older_rej', washDate: '2026-12-20', garmentIds: [10] };
      const newComp = { id: 'c_new_rej', washDate: '2026-12-24', garmentIds: [20, 21] };
      markLaundryItemsWashed([10], olderComp, 'closet_a');
      const afterNew = markLaundryItemsWashed([20, 21], newComp, 'closet_a');

      const res = await pushLaundryBasketToServer(
        'closet_a',
        afterNew,
        async () => ({
          ok: true,
          basket: {
            garmentIds: [],
            lastWashedByGarmentId: {},
            version: 3,
            initialized: true,
          },
          completions: [
            { id: olderComp.id, status: 'rejected', reason: 'HISTORY_FULL', skippedGarmentIds: [10] },
            { id: newComp.id, status: 'rejected', reason: 'HISTORY_FULL', skippedGarmentIds: [20, 21] },
          ],
        }),
        {
          handledCompletionIds: [newComp.id],
          isCallerContextActive: () => true,
        }
      );

      assert.equal(res.ok, true);
      assert.equal(loadLaundryBasket('closet_a', 101).completions, undefined);
      assert.deepEqual(
        (res.completions || []).map((r) => r.id),
        [olderComp.id, newComp.id]
      );
      assert.deepEqual(loadLaundryBasket('closet_a', 101).completionNotice, {
        historyFullCount: 1,
        noAccessCount: 0,
      });
      assert.deepEqual(consumeLaundryCompletionNotice('closet_a', 101), {
        historyFullCount: 1,
        noAccessCount: 0,
      });
      assert.equal(consumeLaundryCompletionNotice('closet_a', 101), null);
    })
  );

  it(
    'stores the completion notice for the original closet when the closet switches in flight',
    withLaundryGlobals(async () => {
      setCurrentDeviceMemberId(101);
      let activeCloset = 'closet_a';
      const closetEvents: Array<string | undefined> = [];
      const prevDispatch = window.dispatchEvent;
      window.dispatchEvent = (ev: Event) => {
        if (ev.type === LAUNDRY_BASKET_EVENT) {
          closetEvents.push((ev as CustomEvent<{ closetKey?: string }>).detail?.closetKey);
        }
        return prevDispatch.call(window, ev);
      };

      const newComp = { id: 'c_inflight_switch', washDate: '2026-12-24', garmentIds: [30, 31] };
      const next = markLaundryItemsWashed([30, 31], newComp, 'closet_a');
      closetEvents.length = 0;

      const res = await pushLaundryBasketToServer(
        'closet_a',
        next,
        async () => {
          activeCloset = 'closet_b';
          return {
            ok: true,
            basket: {
              garmentIds: [],
              lastWashedByGarmentId: {},
              version: 2,
              initialized: true,
            },
            completions: [
              { id: newComp.id, status: 'rejected', reason: 'HISTORY_FULL', skippedGarmentIds: [30, 31] },
            ],
          };
        },
        {
          handledCompletionIds: [newComp.id],
          isCallerContextActive: () => activeCloset === 'closet_a',
        }
      );

      assert.equal(res.ok, true);
      assert.equal(activeCloset, 'closet_b');
      assert.deepEqual(closetEvents, ['closet_a']);
      assert.equal(loadLaundryBasket('closet_a', 101).completions, undefined);
      assert.deepEqual(loadLaundryBasket('closet_a', 101).completionNotice, {
        historyFullCount: 2,
        noAccessCount: 0,
      });
      assert.equal(loadLaundryBasket('closet_b', 101).completionNotice, undefined);
      assert.deepEqual(consumeLaundryCompletionNotice('closet_a', 101), {
        historyFullCount: 2,
        noAccessCount: 0,
      });
      assert.equal(consumeLaundryCompletionNotice('closet_a', 101), null);
    })
  );

  it('gates wash and repair delete buttons in GarmentLifeSheet via canDeleteEvent', () => {
    const sheetPath = path.resolve(
      process.cwd(),
      'src/components/life/GarmentLifeSheet.tsx'
    );
    const sheetSrc = fs.readFileSync(sheetPath, 'utf8');
    const guards = sheetSrc.match(/showWriteControls && item\.deletable && (?:item\.id && )?canDeleteEvent\(item\.id\)/g) || [];
    assert.equal(guards.length, 2);
    assert.match(sheetSrc, /typeof ev\?\.canDelete === 'boolean'/);
  });
});

function createFakeOfflineQueueIndexedDb() {
  interface FakeStore {
    keyPath: string;
    autoIncrement: boolean;
    nextId: number;
    rows: Map<unknown, Record<string, unknown>>;
  }
  const dbs = new Map<string, Map<string, FakeStore>>();

  function ensureDb(name: string): Map<string, FakeStore> {
    let stores = dbs.get(name);
    if (!stores) {
      stores = new Map();
      dbs.set(name, stores);
    }
    return stores;
  }

  function makeHandle(stores: Map<string, FakeStore>) {
    return {
      objectStoreNames: {
        contains: (name: string) => stores.has(name),
      },
      createObjectStore(name: string, options?: { keyPath?: string; autoIncrement?: boolean }) {
        if (!stores.has(name)) {
          stores.set(name, {
            keyPath: options?.keyPath ?? 'id',
            autoIncrement: Boolean(options?.autoIncrement),
            nextId: 1,
            rows: new Map(),
          });
        }
        return {
          createIndex() {
            return {};
          },
        };
      },
      transaction(_names: string | string[]) {
        let pending = 0;
        let completeQueued = false;
        const tx: {
          oncomplete: (() => void) | null;
          onerror: (() => void) | null;
          onabort: (() => void) | null;
          objectStore: (storeName: string) => Record<string, unknown>;
        } = {
          oncomplete: null,
          onerror: null,
          onabort: null,
          objectStore(storeName: string) {
            const store = stores.get(storeName);
            if (!store) throw new Error(`Missing store: ${storeName}`);
            const run = (fn: () => unknown) => {
              pending += 1;
              const req: {
                result: unknown;
                onsuccess: (() => void) | null;
                onerror: (() => void) | null;
              } = { result: undefined, onsuccess: null, onerror: null };
              queueMicrotask(() => {
                try {
                  req.result = fn();
                  req.onsuccess?.();
                } catch {
                  req.onerror?.();
                  tx.onerror?.();
                  return;
                }
                pending -= 1;
                if (pending === 0 && !completeQueued) {
                  completeQueued = true;
                  queueMicrotask(() => tx.oncomplete?.());
                }
              });
              return req;
            };
            const write = (value: Record<string, unknown>) => {
              let key = value[store.keyPath];
              const nextVal = { ...value };
              if (key === undefined && store.autoIncrement) {
                key = store.nextId;
                store.nextId += 1;
                nextVal[store.keyPath] = key;
              }
              store.rows.set(key, nextVal);
              return key;
            };
            return {
              getAll: () => run(() => Array.from(store.rows.values())),
              get: (key: unknown) => run(() => store.rows.get(key)),
              add: (value: Record<string, unknown>) => run(() => write(value)),
              put: (value: Record<string, unknown>) => run(() => write(value)),
              delete: (key: unknown) => run(() => store.rows.delete(key)),
              clear: () => run(() => store.rows.clear()),
            };
          },
        };
        return tx;
      },
      close() {},
    };
  }

  return {
    open(name: string) {
      const req: {
        result: ReturnType<typeof makeHandle> | null;
        onupgradeneeded: (() => void) | null;
        onsuccess: (() => void) | null;
        onerror: (() => void) | null;
        onblocked: (() => void) | null;
      } = { result: null, onupgradeneeded: null, onsuccess: null, onerror: null, onblocked: null };
      queueMicrotask(() => {
        const isNew = !dbs.has(name);
        const stores = ensureDb(name);
        req.result = makeHandle(stores);
        if (isNew) req.onupgradeneeded?.();
        req.onsuccess?.();
      });
      return req;
    },
    deleteDatabase(name: string) {
      const req: { onsuccess: (() => void) | null; onerror: (() => void) | null; onblocked: (() => void) | null } = {
        onsuccess: null,
        onerror: null,
        onblocked: null,
      };
      queueMicrotask(() => {
        dbs.delete(name);
        req.onsuccess?.();
      });
      return req;
    },
    seedQueueRow(row: Record<string, unknown>) {
      const stores = ensureDb('ainventory_offline_v1');
      if (!stores.has('kv_cache')) {
        stores.set('kv_cache', { keyPath: 'key', autoIncrement: false, nextId: 1, rows: new Map() });
      }
      if (!stores.has('mutation_queue')) {
        stores.set('mutation_queue', { keyPath: 'id', autoIncrement: true, nextId: 1, rows: new Map() });
      }
      const q = stores.get('mutation_queue')!;
      const id = row.id !== undefined ? row.id : q.nextId++;
      q.rows.set(id, { ...row, id });
    },
    getAllQueueRows() {
      return Array.from(dbs.get('ainventory_offline_v1')?.get('mutation_queue')?.rows.values() ?? []);
    },
  };
}

describe('offline queue auth isolation', () => {
  it(
    'does not queue or cache member A late 503 after logout and member B login',
    withLaundryGlobals(async () => {
      const prevFetch = globalThis.fetch;
      const deferred: { resolve: ((res: Response) => void) | null } = { resolve: null };
      globalThis.fetch = (async () =>
        new Promise<Response>((resolve) => {
          deferred.resolve = resolve;
        })) as typeof fetch;

      try {
        setSampleDemoMode(false);
        setCurrentDeviceMemberId(101);
        setStoredToken('token_member_a_1234567890_aaa');

        const savePromiseA = apiFetch('/garments', {
          method: 'POST',
          body: JSON.stringify({
            closet_owner: 'closet_a',
            name: 'A Late Coat',
            category: 'outer',
          }),
        });

        await Promise.resolve();
        const resolveA = deferred.resolve;
        assert.ok(resolveA);

        // Member A logs out and member B logs in before A's request returns 503.
        setCurrentDeviceMemberId(GUEST_DEVICE_OWNER_ID);
        setStoredToken(null);
        setCookieSessionActive(false);

        setCurrentDeviceMemberId(202);
        setStoredToken('token_member_b_9876543210_bbb');
        assert.equal(await getQueuedMutationCount(), 0);

        resolveA(
          new Response(JSON.stringify({ error: 'service unavailable' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          })
        );

        await assert.rejects(() => savePromiseA, (err: unknown) => {
          return Boolean(err && typeof err === 'object' && (err as { status?: number }).status === 503);
        });

        assert.equal(await getQueuedMutationCount(), 0);
        assert.equal(await readCachedResponse('/garments?closet=closet_a'), null);
        const sentPaths: string[] = [];
        const flushed = await flushOfflineQueue(async (reqPath) => {
          sentPaths.push(reqPath);
          return { ok: true };
        });
        assert.equal(flushed, 0);
        assert.deepEqual(sentPaths, []);
      } finally {
        setStoredToken(null);
        setCookieSessionActive(false);
        setSampleDemoMode(false);
        globalThis.fetch = prevFetch;
      }
    })
  );

  it(
    'drops late 503 and stops flush when another tab changes the token in localStorage',
    withLaundryGlobals(async (storage) => {
      const prevFetch = globalThis.fetch;
      const deferred: { resolve: ((res: Response) => void) | null } = { resolve: null };
      globalThis.fetch = (async () =>
        new Promise<Response>((resolve) => {
          deferred.resolve = resolve;
        })) as typeof fetch;

      try {
        setSampleDemoMode(false);
        setCurrentDeviceMemberId(101);
        setStoredToken('shared_prefix_1234567890_aaa');

        const savePromiseA = apiFetch('/garments', {
          method: 'POST',
          body: JSON.stringify({
            closet_owner: 'closet_a',
            name: 'A Cross Tab Coat',
            category: 'outer',
          }),
        });

        await Promise.resolve();
        const resolveA = deferred.resolve;
        assert.ok(resolveA);

        // Simulate another tab swapping the token directly in localStorage (same 24-char prefix).
        storage.setItem('ainventory_auth_token', 'shared_prefix_1234567890_bbb');

        resolveA(
          new Response(JSON.stringify({ error: 'service unavailable' }), {
            status: 503,
            headers: { 'Content-Type': 'application/json' },
          })
        );

        await assert.rejects(() => savePromiseA, (err: unknown) => {
          return Boolean(err && typeof err === 'object' && (err as { status?: number }).status === 503);
        });
        assert.equal(await getQueuedMutationCount(), 0);

        // Queue a row for A under token A's scope, then swap token in another tab before flushing via api.ts.
        storage.setItem('ainventory_auth_token', 'token_member_a_1234567890_aaa');
        setStoredToken('token_member_a_1234567890_aaa');
        await applyOptimisticLocalMutation(
          '/garments',
          'POST',
          { closet_owner: 'closet_a', name: 'Queued For A', category: 'outer' },
          true
        );
        assert.equal(await getQueuedMutationCount(), 1);

        const flushFetchCalls: string[] = [];
        globalThis.fetch = (async (input: RequestInfo | URL) => {
          flushFetchCalls.push(String(input));
          return new Response(JSON.stringify({ ok: true, id: 99 }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }) as typeof fetch;

        // Another tab replaces only the auth token without updating this tab's memory or scope key.
        storage.setItem('ainventory_auth_token', 'token_member_b_9876543210_bbb');
        const flushed = await flushPendingOfflineSync();
        assert.equal(flushed, 0);
        assert.deepEqual(flushFetchCalls, []);
      } finally {
        setStoredToken(null);
        setCookieSessionActive(false);
        setSampleDemoMode(false);
        globalThis.fetch = prevFetch;
      }
    })
  );

  it(
    'never sends ownerless queue rows and keeps them stored untouched',
    withLaundryGlobals(async () => {
      const prevIndexedDb = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB');
      const fakeIdb = createFakeOfflineQueueIndexedDb();
      Object.defineProperty(globalThis, 'indexedDB', {
        value: fakeIdb,
        configurable: true,
        writable: true,
      });

      try {
        await purgeAllLocalUserData();
        const ownerlessDefault = {
          id: 1,
          path: '/garments',
          method: 'POST',
          body: { closet_owner: 'closet_b', name: 'Legacy Default', category: 'outer' },
          retryCount: 0,
          userScope: 'default',
          createdAt: 1000,
        };
        const ownerlessMatchingScope = {
          id: 2,
          path: '/garments',
          method: 'POST',
          body: { closet_owner: 'closet_b', name: 'Legacy Scope B', category: 'outer' },
          retryCount: 0,
          userScope: 'scope-202',
          createdAt: 2000,
        };
        fakeIdb.seedQueueRow(ownerlessDefault);
        fakeIdb.seedQueueRow(ownerlessMatchingScope);

        setCurrentDeviceMemberId(202);
        setOfflineUserScope('scope-202');

        assert.equal(await getQueuedMutationCount(), 0);
        const sentPaths: string[] = [];
        const flushed = await flushOfflineQueue(async (reqPath) => {
          sentPaths.push(reqPath);
          return { ok: true };
        });
        assert.equal(flushed, 0);
        assert.deepEqual(sentPaths, []);
        assert.deepEqual(fakeIdb.getAllQueueRows(), [ownerlessDefault, ownerlessMatchingScope]);
      } finally {
        await purgeAllLocalUserData();
        if (prevIndexedDb) {
          Object.defineProperty(globalThis, 'indexedDB', prevIndexedDb);
        } else {
          delete (globalThis as Record<string, unknown>).indexedDB;
        }
      }
    })
  );
});
