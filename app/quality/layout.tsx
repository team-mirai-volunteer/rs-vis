import { pageMetadata } from '@/app/lib/page-metadata';
import { loadProjectDetails } from '@/app/lib/api/project-details-loader';
import { loadQualityScores } from '@/app/lib/api/quality-scores-loader';
import { birthrateCandidates, topicEvidence } from '@/app/lib/search/birthrate';
import sheetLinks from '@/app/lib/search/birthrate-links.json';
import { SUPPORTED_YEARS } from '@/types/rs-year';
import { BirthrateProvider } from '@/client/components/quality/BirthrateFilter';

export const metadata = pageMetadata('/quality');

export default function Layout({ children }: { children: React.ReactNode }) {
  // ビルド時に候補と根拠を抽出する。全事業の本文はブラウザに送らない。
  const editions = Object.fromEntries(SUPPORTED_YEARS.map(sheet => {
    const { items } = loadQualityScores(sheet);
    const matches = birthrateCandidates(items, loadProjectDetails(sheet), sheetLinks[sheet]);
    return [sheet, matches.map(topicEvidence)];
  }));
  return <BirthrateProvider editions={editions}>{children}</BirthrateProvider>;
}
