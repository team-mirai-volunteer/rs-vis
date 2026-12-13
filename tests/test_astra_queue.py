"""Small isolated queue, no ChatGPT calls or changes to the real dataset."""
import contextlib
import gzip
import io
import json
import os
from pathlib import Path
import sys
import tempfile
import unittest
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / 'scripts'))
import astra_queue as q


class QueueTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.addCleanup(os.chdir, os.getcwd())
        os.chdir(tmp.name)
        self.folder = q.ROOT / '2026/v1'
        q.save(q.ROOT / 'prompts/v1.md', b'prompt')
        q.save(q.BASE, [dict(pid=p, name=p, execAmount=1, budgetAmount=2, axisBudget=100)
                        for p in ('1', '2')])
        q.save(q.REC, {p: [{'a2':10}, {'a2':30}] for p in ('1', '2')})
        q.save(Path('tests/fixtures/quality-evaluation-anchors.json'), {})
        for key in ('1-2','2-1','3-1','4-1','5-2'):
            q.save(Path('data/year_2026') / (key+'.csv'), b'')
        for name, fn in [('build', lambda ids: ({}, {p:dict(name=p) for p in ids})),
                         ('rubric',lambda ids: {})]:
            mocked = patch.object(q, name, fn)
            mocked.start()
            self.addCleanup(mocked.stop)

    def run_action(self, action):
        with contextlib.redirect_stdout(io.StringIO()):
            q.run(SimpleNamespace(action=action, limit=2, batch=2))

    def answer(self, pid):
        return dict(pid=pid, **{k:[6,'ok'] for k in q.AXES}, transparency=[[1,'03'],[1,'33']],
                    transparencyReason='ok', sources=[], question='why?')

    def test_resume_retry_and_release(self):
        a, b = self.answer('1'), self.answer('2')
        with patch.object(q, 'evaluate', return_value=[a, dict(b, transparency=[]) ]):
            with self.assertRaises(ValueError):
                self.run_action('run')
        with self.assertRaises(ValueError):
            self.run_action('release')
        self.assertFalse(q.RELEASE.exists())
        with patch.object(q, 'evaluate', return_value=[b]) as mock:
            self.run_action('run')
            mock.assert_not_called()
            self.run_action('retry')
            self.assertEqual(list(mock.call_args.args[2]), ['2'])
            self.run_action('run')
            mock.assert_called_once()
        self.run_action('release')
        release = json.loads(gzip.decompress(q.RELEASE.read_bytes()))
        self.assertEqual(release['baseHash'], q.digest(q.BASE.read_bytes()))
        self.assertEqual([r['axisIdentify'] for r in release['items']], [75,75])
        self.assertNotIn('aiSource', q.read(q.BASE)[0])
        q.save(self.folder / 'results/1.json', b'{')
        with self.assertRaises(ValueError):
            self.run_action('release')
        q.save(q.ROOT / 'prompts/v1.md', b'changed')
        with self.assertRaises(ValueError):
            self.run_action('run')

    def test_invalid_scores(self):
        for change in [dict(design=[11,'x']), dict(proportionality=None), dict(sources=[{}]),
                       dict(transparency=[[2,'44']]), dict(question=' ')]:
            with self.assertRaises((ValueError,KeyError)):
                q.project(q.read(q.BASE)[0], q.read(q.REC)['1'], dict(self.answer('1'), **change))


if __name__ == '__main__':
    unittest.main()
