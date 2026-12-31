import json
from collections import Counter, defaultdict

lines = open(r'C:\Users\domin\.gemini\antigravity\brain\2f3bc68a-beda-462a-b12d-96042ab87cd6\scratch\git-profile-tests.jsonl', encoding='utf-8').read().splitlines()
rp_args = Counter()
rp_dur = defaultdict(float)
for l in lines:
    o = json.loads(l)
    a = o['args']
    if a and a[0] == 'rev-parse':
        # normalize commit/branch hashes or paths if any, keep flags exact
        norm = []
        for tok in a[1:]:
            if len(tok) == 40 and all(c in '0123456789abcdef' for c in tok.lower()):
                norm.append('<SHA>')
            elif ':\\' in tok or ':/' in tok:
                norm.append('<PATH>')
            else:
                norm.append(tok)
        key = ' '.join(norm)
        rp_args[key] += 1
        rp_dur[key] += o['durationMs']

total_rp = sum(rp_args.values())
print(f"Total rev-parse calls: {total_rp}")
for k, cnt in rp_args.most_common(25):
    print(f"  {cnt:4d} ({cnt/total_rp*100:5.1f}%) | {rp_dur[k]/1000:6.2f}s | rev-parse {k}")
