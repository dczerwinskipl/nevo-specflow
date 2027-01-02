import json
from collections import defaultdict

lines = open(r'C:\Users\domin\.gemini\antigravity\brain\2f3bc68a-beda-462a-b12d-96042ab87cd6\scratch\git-profile-tests.jsonl', encoding='utf-8').read().splitlines()
print('Logged events:', len(lines))
by_sub = defaultdict(lambda: [0, 0.0, []])
dupes = defaultdict(int)
for ln in lines:
    o = json.loads(ln)
    a = o['args']
    sub = f"{a[0]} {a[1]}" if len(a)>1 and a[0] in ('worktree','cat-file','ls-tree','for-each-ref') else a[0]
    by_sub[sub][0] += 1
    by_sub[sub][1] += o['durationMs']
    by_sub[sub][2].append(o['durationMs'])
    dupes[(o['cwd'], tuple(a))] += 1
tot_ms = sum(v[1] for v in by_sub.values())
print(f'Total Git process time (sum of spawns): {tot_ms/1000:.2f}s | Repeated identical (cwd+args): {sum(v-1 for v in dupes.values() if v>1)}')
for sub, (cnt, ms, ds) in sorted(by_sub.items(), key=lambda x: -x[1][1])[:18]:
    ds.sort()
    print(f'{sub:25s} | n={cnt:4d} ({cnt/len(lines)*100:4.1f}%) | sum={ms/1000:6.2f}s ({ms/tot_ms*100:4.1f}%) | avg={ms/cnt:5.1f}ms | med={ds[len(ds)//2]:5.1f}ms | p90={ds[int(len(ds)*0.9)]:5.1f}ms')
