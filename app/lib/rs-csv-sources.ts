import catalog from '@/public/rs-csv-links.json';

/** 公式配布画面を開けない場合も、確認済みの直接リンクをそのまま使えるようにする。 */
export const RS_CSV_INDEX_PATH = '/rs-csv-links.json';
export const RS_CSV_TERMS = catalog.terms;
export const RS_CSV_SUMMARIES = catalog.files.filter(file => file.code === '2-1');
