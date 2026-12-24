import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  buildGarmentLifeExport,
  buildGarmentLifeView,
} from '../../src/services/garmentLife.ts';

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
      label: '옷장에 넣은 지 10일',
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
      label: '옷장에 넣은 지 4일',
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
