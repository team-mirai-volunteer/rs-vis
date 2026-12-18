import assert from 'node:assert/strict';
import test from 'node:test';
import { sankeyPageState } from '../client/lib/ai/sankey-page-state';
import { runByokChat } from '../client/lib/ai/byok-chat';
import { OPENROUTER_CHAT_COMPLETIONS_URL } from '../client/lib/ai/openrouter-caller';
import type { GraphData } from '../types/sankey-svg';
import type { LlmMessage } from '../app/lib/ai/chat-core';

const revenue = {
  name: '保険収入（年金）', value: 100,
  details: { column: 'revenue' as const, revenueAmount: 500, accountType: 'special' as const },
};

test('絞込中の表示額と元の歳入全額を区別し、選択解除で破棄する', () => {
  const summary = sankeyPageState(revenue, 2024, '当初予算', true)!;
  assert.deepEqual(JSON.parse(summary), {
    予算年度: 2024, 選択項目: revenue.name, 列: '歳入', 表示額: 100, 単位: '円',
    金額の基準: '当初予算', 絞り込み中: true, 会計区分: '特別会計', 歳入全額: 500, 会計から先は按分: true,
  });
  const next = sankeyPageState({ ...revenue, name: '保険収入（労働保険）' }, 2025, '決算', false)!;
  assert.doesNotMatch(next, /年金|2024|当初予算/);
  assert.equal(sankeyPageState(null, 2025, undefined, false), null);
});

test('送信する関連行を限定し、支出先・落札情報を送らない', () => {
  const items = Array.from({ length: 20 }, (_, i) => ({
    name: '表示名' + i, value: 400 - i, details: { column: 'account' as const },
  }));
  const state = JSON.parse(sankeyPageState(revenue, 2024, '当初', false, { column: 'account', items })!);
  assert.equal(state.関連タブ.先頭の関連項目.length, 3);
  assert.equal(state.関連タブ.件数, 20);
  for (const column of ['recipient', 'award'] as const) {
    const node = { name: '非送信', value: 135790, details: { column, projectId: 97531, aggregatedTop: [{ id: '1', name: '非送信', amount: 1 }] } };
    for (const tab of [column, 'program-spending'] as const) {
      const json = sankeyPageState(node, 2024, '支出額', false, { column: tab, items })!;
      assert.doesNotMatch(json, /非送信|表示名|135790|97531|事業ID|表示額|関連タブ/);
      assert.equal(JSON.parse(json).予算年度, 2024);
    }
    const linked = sankeyPageState(revenue, 2024, '支出額', false, { column, items: [node] })!;
    assert.doesNotMatch(linked, /非送信|135790|関連タブ/);
  }
});

test('ブラウザ直接接続でも表示データは最後の質問にだけ添付する', async t => {
  const context = { page: 'サンキー図', pageState: sankeyPageState(revenue, 2024, '当初予算', false)! };
  const messages = [{ role: 'user' as const, content: 'この保険収入の内訳は？' }];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, OPENROUTER_CHAT_COMPLETIONS_URL);
    const sent: LlmMessage[] = JSON.parse(String(init.body)).messages;
    assert.doesNotMatch(sent[0].content!, /保険収入（年金）/);
    assert.match(sent[0].content!, /推測で補わない/);
    assert.ok(sent.at(-1)?.content?.includes(context.pageState));
    return Response.json({ choices: [{ message: { role: 'assistant', content: 'この表示からは確認できません' } }] });
  });
  const result = await runByokChat({
    messages, context, settings: { apiKey: 'mock', model: 'mock' },
    getGraph: async () => ({ nodes: [] } as unknown as GraphData),
  });
  assert.equal(result.toolCalls, 0);
  assert.equal(messages[0].content, 'この保険収入の内訳は？');
});
