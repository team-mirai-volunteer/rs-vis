"""Build an isolated 2026 pilot packet. Run from repository root."""
import json, sys
from astra_packet import build
from pathlib import Path

out = Path(sys.argv[1])
out.mkdir(parents=True, exist_ok=False)
def write(name, value):
    (out / (name + '.json')).write_text(json.dumps(value, ensure_ascii=False, indent=1), encoding='utf8')

rules, data = build(('468','7734','1','1805','6422'))
write('rubric', rules)
for pid, item in data.items():
    write(pid, item)
