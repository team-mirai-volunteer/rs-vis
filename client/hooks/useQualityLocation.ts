'use client';

import { useCallback, useEffect, useState } from 'react';
import { isRequestYear, type QualityYear } from '@/app/lib/api/quality-year';
import { detailSectionFromHash, type DetailSectionId } from '@/app/lib/quality-detail';
import { fiscalYear, LATEST_SHEET_YEAR, sheetYearFromParams } from '@/app/lib/rs-fiscal-year';
import { parseTopicTerm, TOPIC_KEYS, type TopicFilter } from '@/app/lib/search/birthrate';
import { readQualityList, writeQualityList, type QualityListState } from '@/client/lib/quality-list-state';
import { useRememberView } from '@/components/navigation/AppHeader';

export type QualityMode = 'project' | 'section' | 'policy';
type QualityLocation = {
  year: QualityYear;
  mode: QualityMode;
  detailPid: string | null;
  detailSection?: DetailSectionId;
  topic: TopicFilter | null;
  ministry: string;
  fallbackYear: boolean;
  list: QualityListState;
};
const INITIAL: QualityLocation = {
  year: String(LATEST_SHEET_YEAR) as QualityYear, mode: 'project', detailPid: null, topic: null, ministry: '', fallbackYear: false,
  list: readQualityList(new URLSearchParams(), false),
};

function readLocation(): QualityLocation {
  const params = new URLSearchParams(window.location.search);
  const detailPid = params.get('detail') || null;
  const mode = params.get('mode');
  // 旧リンクの mode=direct/related は「一致の種類」。評価一覧の表示単位と分ける。
  const selected = params.get('topic') ?? (params.get('view') === 'birthrate' ? 'birthrate' : null);
  const topic = mode === 'section' || mode === 'policy' ? undefined : TOPIC_KEYS.find(key => key === selected);
  const match = params.get('match') ?? mode;
  const year = sheetYearFromParams(params, 'year', !topic) as QualityYear;
  return {
    year,
    mode: mode === 'section' || mode === 'policy' ? mode : 'project',
    list: readQualityList(params, isRequestYear(year)),
    topic: topic ? {
      key: topic,
      match: match === 'direct' || match === 'related' ? match : 'all',
      term: parseTopicTerm(topic, params.get('term')),
    } : null,
    ministry: params.get('ministry') ?? '',
    fallbackYear: !!topic && (params.has('fiscalYear')
      ? params.get('fiscalYear') !== String(fiscalYear(year))
      : params.has('year') && params.get('year') !== year),
    detailPid,
    detailSection: detailPid ? detailSectionFromHash(window.location.hash) : undefined,
  };
}

function writeFilters(url: URL, { topic, ministry, year, list }: QualityLocation) {
  const p = url.searchParams;
  if (p.get('view') === 'birthrate') p.delete('view');
  if (p.get('mode') === 'direct' || p.get('mode') === 'related') p.delete('mode');
  if (topic) {
    p.delete('year');
    p.set('fiscalYear', String(fiscalYear(year)));
    p.set('topic', topic.key);
  } else p.delete('topic');
  if (topic && topic.match !== 'all') p.set('match', topic.match);
  else p.delete('match');
  if (topic?.term) p.set('term', topic.term);
  else p.delete('term');
  if (ministry) p.set('ministry', ministry);
  else p.delete('ministry');
  writeQualityList(p, list, isRequestYear(year), !!topic);
}

// 同一の一覧で条件や詳細だけを変える。履歴に現在のルート情報を保ち、直前のURLの
// 反映が遅れて、戻る操作で復元した年度や表示単位を上書きするのを防ぐ。
function updateHistory(url: URL, method: 'replaceState' | 'pushState') {
  if (url.href === window.location.href) return;
  const { history } = window;
  history[method](history.state, '', url);
}

/** Keep detail selection in browser history; legacy ?pid= remains a list filter. */
export function useQualityLocation() {
  const [location, setLocation] = useState<QualityLocation>(INITIAL);
  const [ready, setReady] = useState(false);
  const rememberView = useRememberView();
  useEffect(() => {
    if (!ready || !rememberView) return;
    const url = new URL('/quality', window.location.origin);
    const year = fiscalYear(location.year);
    url.searchParams.set('fiscalYear', String(year));
    if (location.mode !== 'project') url.searchParams.set('mode', location.mode);
    writeFilters(url, location);
    rememberView('/quality', year, url.searchParams.toString());
  }, [ready, location, rememberView]);
  useEffect(() => {
    const read = () => {
      const next = readLocation();
      if (next.topic) {
        const url = new URL(window.location.href);
        writeFilters(url, next);
        updateHistory(url, 'replaceState');
      }
      setLocation(next);
    };
    read();
    setReady(true);
    window.addEventListener('popstate', read);
    return () => window.removeEventListener('popstate', read);
  }, []);

  const navigate = useCallback((change: Partial<QualityLocation>) => {
    const next = { ...location, ...change, detailSection: undefined };
    if (next.year !== location.year || next.mode !== location.mode) next.list = { ...next.list, page: 1 };
    const url = new URL(window.location.href);
    // 一覧に戻るときや別の事業を開くときに節を引き継がない。#list 等は維持する。
    if (detailSectionFromHash(url.hash)) url.hash = '';
    // 旧共有URLはそのまま読める。新規リンクは実績年度を明示する。
    if (url.searchParams.has('year') && !url.searchParams.has('fiscalYear') && next.year !== '2026') {
      const legacy = url.searchParams.get('year');
      url.searchParams.set('year', legacy === '2026' && next.year === 'r2026' ? legacy : next.year);
    }
    else { url.searchParams.delete('year'); url.searchParams.set('fiscalYear', String(fiscalYear(next.year))); }
    if (next.mode !== 'project') url.searchParams.set('mode', next.mode);
    else url.searchParams.delete('mode');
    if (next.detailPid) url.searchParams.set('detail', next.detailPid);
    else url.searchParams.delete('detail');
    if (next.mode !== 'project' || isRequestYear(next.year)) next.topic = null;
    writeFilters(url, next);
    updateHistory(url, 'pushState');
    setLocation(next);
  }, [location]);

  // 絞り込みごとに履歴を増やさず、詳細から戻ったときに同じ条件を復元する。
  const setFilters = useCallback((change: Partial<Pick<QualityLocation, 'topic' | 'ministry'>> & { list?: Partial<QualityListState> }) => {
    const next = { ...location, ...change, list: { ...location.list, page: 1, ...change.list } };
    const url = new URL(window.location.href);
    writeFilters(url, next);
    updateHistory(url, 'replaceState');
    setLocation(next);
  }, [location]);
  const setYear = useCallback((year: QualityYear) => navigate({ year, detailPid: null, ministry: '', fallbackYear: false }), [navigate]);
  const setMode = useCallback((mode: QualityLocation['mode']) => navigate({ mode, detailPid: null }), [navigate]);
  const openDetail = useCallback((detailPid: string) => navigate({ detailPid }), [navigate]);
  const closeDetail = useCallback(() => navigate({ detailPid: null }), [navigate]);
  return { ...location, ready, setFilters, setYear, setMode, openDetail, closeDetail };
}
