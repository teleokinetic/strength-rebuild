#!/usr/bin/env python3
"""The counter. Forte and Strength Rebuild share how things move and feel through shared.css,
which holds the same bytes in both repos. This script keeps the two honest:

  python3 tools/count.py                    counts what styles.css still types by hand
  python3 tools/count.py --other ../other   also checks shared.css matches the other app's copy
  python3 tools/count.py --set-baseline     records today's counts as the line not to cross

It exits 1 if a count has gone up since the baseline, or if the two shared.css files differ.
A new curve, time or corner should be a name in shared.css (copied to the other app), not a number typed here."""
import hashlib, json, os, re, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
BASE = os.path.join(ROOT, 'tools', 'count.baseline.json')

def read(path):
    with open(path, encoding='utf-8') as f:
        return f.read()

def strip_comments(css):
    return re.sub(r'/\*.*?\*/', '', css, flags=re.S)

def count(css):
    css = strip_comments(css)
    curves = re.findall(r'cubic-bezier\([^)]*\)', css)
    times = []
    for decl in re.findall(r'(?:transition|animation)(?:-duration|-delay)?\s*:\s*([^;}]+)', css):
        times += re.findall(r'(?<![\w.-])(\d*\.?\d+m?s)\b', decl)
    corners = []
    for decl in re.findall(r'border-radius\s*:\s*([^;}]+)', css):
        corners += re.findall(r'(?<![\w.-])(\d*\.?\d+px)\b', decl)
    pressed = []
    for body in re.findall(r':active[^{]*\{([^}]*)\}', css):
        pressed += re.findall(r'scale\(\s*(\d*\.?\d+)\s*\)', body) + re.findall(r'opacity\s*:\s*(\d*\.?\d+)', body)
    def tally(xs):
        return {'typed': len(xs), 'different': len(set(x.replace(' ', '') for x in xs))}
    return {'curves': tally(curves), 'times': tally(times), 'corners': tally(corners), 'pressed': tally(pressed)}

def sha(path):
    return hashlib.sha256(read(path).encode('utf-8')).hexdigest()

def main():
    args = sys.argv[1:]
    now = count(read(os.path.join(ROOT, 'styles.css')))
    shared = os.path.join(ROOT, 'shared.css')
    names = len(re.findall(r'^\s*--[\w-]+\s*:', strip_comments(read(shared)), flags=re.M))
    print(f'shared.css: {names} names, sha256 {sha(shared)[:16]}')
    print('typed by hand in styles.css (how many, how many different):')
    for k, v in now.items():
        print(f'  {k:8} {v["typed"]:4} {v["different"]:4}')
    bad = False
    if '--set-baseline' in args:
        with open(BASE, 'w', encoding='utf-8') as f:
            json.dump(now, f, indent=1); f.write('\n')
        print('baseline recorded')
    elif os.path.exists(BASE):
        base = json.loads(read(BASE))
        for k, v in now.items():
            if v['different'] > base[k]['different']:
                print(f'  UP: {k} has {v["different"]} different values, baseline {base[k]["different"]}. Name it in shared.css instead.')
                bad = True
        if not bad:
            print('nothing has gone up since the baseline')
    if '--other' in args:
        other = os.path.join(args[args.index('--other') + 1], 'shared.css')
        if not os.path.exists(other):
            print(f'no shared.css at {other}'); bad = True
        elif sha(other) != sha(shared):
            print(f'shared.css DIFFERS from {other}. Bring them back together before shipping either app.'); bad = True
        else:
            print('shared.css matches the other app, byte for byte')
    sys.exit(1 if bad else 0)

if __name__ == '__main__':
    main()
