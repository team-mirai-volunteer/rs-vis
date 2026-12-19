"""Read only source evidence. Never send current grades to the evaluator."""
import csv
import json
from pathlib import Path


def rubric(pids):
    anchors = json.loads(Path('tests/fixtures/quality-evaluation-anchors.json').read_text(encoding='utf8'))
    data = {pid: {} for pid in pids}
    rules = {axis: [[a['score'], a['label']] for a in anchors[key] if str(a.get('pid')) not in data]
             for axis,key in zip(('design','evidence','proportionality','necessity'),
                                 ('anchors','evidenceAnchors','proportionalityAnchors','necessityAnchors'))}
    rules['特定可能性'] = ['その他、匿名等','曖昧','文脈でほぼ特定','正式名と法人番号または公的機関の正式名']
    rules['使途説明性'] = ['なし','定型句のみ','概ね具体的','対象・内容が明確で検証可能']

    return rules


def build(pids):
    data = {pid: {} for pid in pids}
    for key in ('1-2','2-1','3-1','4-1','5-2'):
        with next(Path('data/year_2026').glob(key+'*.csv')).open(encoding='utf-8-sig',newline='') as f:
            reader = csv.reader(f)
            head = next(reader)
            for row in reader:
                if len(row)<4 or row[2] not in data: continue
                item = data[row[2]]
                item['name'] = row[3]
                if key=='2-1' and row[13]!='2025': continue
                record = {k:v for k,v in zip(head[13:],row[13:]) if v and (not k.isdigit() or k in ('2024','2025'))}
                if key=='3-1' and row[28] and not record.get('2025') and not record.get('2024'): continue
                if record: item.setdefault(key,[]).append(record)
    rec = json.loads(Path('public/data/project-quality-recipients-2026.json').read_text(encoding='utf8'))
    for pid,item in data.items():
        item['recipients'] = [{k:r.get(k) for k in ('n','cn','role','cc','a2','chain')} for r in rec[pid]]
    return rubric(pids), data
