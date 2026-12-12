#!/usr/bin/env python3
"""Compress/decompress Atlas training-data shards.

Usage:
  python3 decompress.py            # imported/*.jsonl.gz -> *.jsonl
  python3 decompress.py --compress # imported/*.jsonl -> *.jsonl.gz
Run from the training-data/ folder. Text only; no dependencies.
"""
import gzip, glob, os, sys
here = os.path.dirname(os.path.abspath(__file__))
imp = os.path.join(here, 'imported')
if '--compress' in sys.argv:
    for p in sorted(glob.glob(os.path.join(imp, '*.jsonl'))):
        data = open(p, 'rb').read()
        open(p + '.gz', 'wb').write(gzip.compress(data, compresslevel=9, mtime=0))
        print(p + '.gz', os.path.getsize(p + '.gz'))
else:
    for p in sorted(glob.glob(os.path.join(imp, '*.jsonl.gz'))):
        data = gzip.decompress(open(p, 'rb').read())
        open(p[:-3], 'wb').write(data)
        print(p[:-3], len(data))
