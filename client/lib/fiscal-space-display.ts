import { POLICIES, SECTOR_LABELS, TRILLION } from '@/app/lib/fiscal-space/assumptions';
import type { FiscalCalculation } from './fiscal-space-engine';
import type { ConstraintId, FiscalSpaceEstimate, ModelParameters, Sector } from '@/types/fiscal-space';

export type FiscalMode = 'simple' | 'detail';

export function fiscalModeFromUrl(url: URL): FiscalMode {
  if (url.searchParams.get('panel') === 'optimization' || url.hash.startsWith('#fiscal-')) return 'detail';
  const mode = url.searchParams.get('mode');
  if (mode === 'simple' || mode === 'detail') return mode;
  // モード導入前に作られた共有リンクでは、詳細条件と従来の結果を表示する。
  return url.hash.startsWith('#scenario=') ? 'detail' : 'simple';
}

export function fiscalModeUrl(url: URL, mode: FiscalMode) {
  const next = new URL(url.href);
  next.searchParams.delete('panel');
  next.searchParams.set('mode', mode);
  if (mode === 'simple' && next.hash.startsWith('#fiscal-')) next.hash = '';
  return next;
}

const limits: Record<ConstraintId, string> = {
  debt: '政府の借金の大きさ', interestGdp: '経済規模に対する利払いの負担',
  interestTax: '税・保険料収入に対する利払いの負担', gfn: '政府が調達する資金の大きさ',
  inflation: '物価の上がり方', capacity: '国内で生産できる量', labour: '働き手の不足',
  sector: '産業ごとの生産能力', energy: '電力の供給力', external: '輸入への依存度',
};

// 年額は手入力の最小単位（1億円）まで保持する。探索額は概算なので原則0.1兆円単位。
export function policyAmount(yen: number, minimumFractionDigits = 1) {
  if (yen > 0 && yen < TRILLION / 10) {
    const oku = yen / 1e8;
    return oku < 1 ? '1億円未満' : Math.round(oku).toLocaleString('ja-JP') + '億円';
  }
  return (yen / TRILLION).toLocaleString('ja-JP', { minimumFractionDigits, maximumFractionDigits: 4 }) + '兆円';
}

export function envelopeAmount(yen: number) {
  if (yen > 0 && yen < TRILLION / 10) return policyAmount(yen);
  return (yen / TRILLION).toFixed(1) + '兆円';
}

function sectorName(sector: Sector) {
  return sector === 'general' ? '全産業' : SECTOR_LABELS[sector] + '分野';
}

// 判定に使うのは現在の配分で試算した各条件。探索の許容幅と表示の丸めは補足にだけ用いる。
export function assessAnnualInput({ totalYen, constraints, inputStresses, estimate, p }: Pick<FiscalCalculation,
  'totalYen' | 'constraints' | 'inputStresses' | 'estimate' | 'p'>) {
  let reason = explainEnvelope(estimate, p.inflationRule);
  if (!totalYen) return { status: 'empty', text: '追加する年額が設定されていません。', note: '', reason } as const;
  const breach = constraints.find(c => c.status === 'violated');
  const incomplete = !constraints.length || constraints.some(c => c.status === 'unevaluated' || c.coverageComplete === false);
  const failed = inputStresses.filter(s => s.violated);
  const partial = incomplete || inputStresses.some(s => s.incomplete);
  const status = breach || failed.length ? 'violated' : partial ? 'unevaluated' : 'safe';
  const subject = `年${policyAmount(totalYen, 0)}` + (inputStresses.length ? 'の場合、通常時は' : 'では');
  let text = breach ? subject + '条件を超えています。' : incomplete ? '未評価の項目があり、条件内か判定できません。' : subject + '条件内です。';
  if (failed.length) text += '「' + failed.map(s => s.label).join('」「') + '」で条件を超えています。';
  if (partial && (!incomplete || breach)) text += '一部の項目は未評価です。';
  if (!partial && !breach && !failed.length && inputStresses.length) text += '選んだリスクを個別に加えても条件内です。';

  const limit = estimate.recommendedEnvelope;
  const gap = limit - totalYen;
  let note = '';
  const ordinary = estimate.recommendedEnvelope === estimate.theoreticalMaximum;
  if (!partial && limit > 0 && estimate.status !== 'unevaluated' && !(estimate.status === 'search-cap' && ordinary)) {
    if (Math.abs(gap) <= estimate.tolerance || envelopeAmount(limit) === envelopeAmount(totalYen)) {
      note = '参考上限に近い金額です。上限は概算です。';
    } else if (status === 'safe' && gap > 0) {
      note = '目安まであと' + (gap < TRILLION / 10 ? '0.1兆円未満' : '約' + envelopeAmount(gap)) + 'です。';
    } else if (status === 'violated' && gap < 0) {
      note = '参考上限との差は' + (-gap < TRILLION / 10 ? '0.1兆円未満' : '約' + envelopeAmount(-gap)) + 'です。';
    }
  }
  // 金額の表示が同じでも、設定した年額での稼働率は閾値の両側に分かれる。
  const boundary = estimate.constraints.find(c => c.status === 'violated');
  const actual = constraints.find(c => c.id === 'sector');
  if (ordinary && estimate.status === 'boundary' && boundary?.id === 'sector' &&
      actual?.sector && actual.sector === boundary.sector && actual.year === boundary.year &&
      !partial && actual.utilization >= .99 && (!breach || breach.id === 'sector')) {
    const current = (actual.currentValue * 100).toFixed(3);
    const ceiling = Number((actual.threshold * 100).toFixed(3));
    const value = Number(current) === ceiling && actual.currentValue !== actual.threshold
      ? `上限の${ceiling}%をわずかに${breach ? '超えます' : '下回ります'}`
      : `${current}%です（上限${ceiling}%）`;
    reason = `${actual.year}年目の${sectorName(actual.sector)}の稼働率は${value}。`;
  } else if (breach) {
    text += `対象は${limits[breach.id]}${constraints.filter(c => c.status === 'violated').length > 1 ? 'など' : ''}です。`;
  }
  return { status, text, note, reason } as const;
}

// 設定した年額での判定と、同じ配分のまま年額を増やしたときの境界を混同しない。
export function explainEnvelope(estimate: FiscalSpaceEstimate, rule: ModelParameters['inflationRule'] = 'peak') {
  if (estimate.status === 'empty-mix') return '金額を選ぶと、物価や人手などの条件に収まる年額の目安が分かります。';
  if (estimate.status === 'unevaluated') return '必要なデータが足りないため、目安を計算できません。';
  const first = estimate.constraints.find(c => c.status === 'violated');
  const when = first?.id === 'inflation' && rule === 'average' ? '評価期間の平均' : first && `${first.year}年目`;
  if (estimate.status === 'baseline-violated') {
    return '政策を加える前から、設定した条件を超えています。' + (first ? `対象は${limits[first.id]}（${when}）です。` : '');
  }
  if (estimate.recommendedEnvelope < estimate.theoreticalMaximum) {
    const binding = estimate.stress?.filter(s => s.selected && s.amount === estimate.recommendedEnvelope) ?? [];
    const labels = binding.map(s => s.id === 'rate' ? '借り換え金利が1ポイント上昇' : s.label.replace('輸入物価', '輸入価格'));
    if (labels.length === 0) return '「詳しく」で選んだ条件を考慮した目安です。';
    if (binding.some(s => s.status === 'baseline-violated')) {
      return `「${labels.join('」「')}」の想定では、政策を加える前から設定した条件を超えています。`;
    }
    const reasons = [...new Set(binding.map(s => s.binding).filter(Boolean))];
    return `「${labels.join('」「')}」を考慮し、目安を引き下げています。` +
      (reasons.length ? `上限を決めるのは${reasons.join('、')}です。` : '');
  }
  if (estimate.status === 'revenue-cap') {
    const policy = POLICIES.find(p => p.id === estimate.limitingPolicy);
    if (!policy) return '減らせる税金や保険料の額が上限です。';
    const source = policy.id === 'social-insurance' ? '保険料収入' : '税収';
    return `今の配分では「${policy.name}」の金額が、対象の${source}から計算した上限に達するのが目安です。`;
  }
  if (estimate.status === 'search-cap') return '試算した範囲では限界に達しませんでした。表示額は調べた範囲の上端です。';
  if (!first) return '今の配分で、設定した条件を満たす年額の目安です。';
  const threshold = Number((first.threshold * 100).toFixed(3)) + '%';
  if (first.id === 'inflation') {
    return `${when}の物価上昇率が、設定した上限（${threshold}）に達する年額が目安です。`;
  }
  if (first.id === 'sector' && first.sector) {
    return `${when}に${sectorName(first.sector)}の稼働率が、想定した上限（${threshold}）に届く年額です。`;
  }
  return `この配分で上限を決めるのは、${first.year}年目の${limits[first.id]}です。`;
}
