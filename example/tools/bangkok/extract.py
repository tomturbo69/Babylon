"""Reduces downloaded OpenStreetMap tiles to what the city needs. Usage: python extract.py <dir with *.osm> <osm.json.gz>
The tiles come from https://api.openstreetmap.org/api/0.6/map?bbox=... for 100.5085,13.7130 to 100.5475,13.7345. Data (c) OpenStreetMap contributors, ODbL 1.0."""
import gzip, json, sys, xml.etree.ElementTree as E
from pathlib import Path
KEYS = {'highway', 'building', 'building:part', 'railway', 'waterway', 'natural', 'leisure', 'landuse', 'amenity', 'tourism', 'shop', 'office', 'name', 'name:en', 'lanes', 'oneway', 'bridge', 'tunnel', 'layer', 'width', 'level',
        'height', 'min_height', 'building:levels', 'building:min_level', 'building:colour', 'building:material', 'roof:shape', 'area', 'crossing', 'junction', 'access', 'construction', 'water', 'religion', 'service', 'sidewalk'}
nodes, ways, rels = {}, {}, {}
for f in Path(sys.argv[1]).glob('*.osm'):
    for e in E.parse(f).getroot():
        t = {k.get('k'): k.get('v') for k in e.findall('tag') if k.get('k') in KEYS}
        if e.tag == 'node': nodes[e.get('id')] = (float(e.get('lon')), float(e.get('lat')), t)
        elif e.tag == 'way': ways[e.get('id')] = (t, [n.get('ref') for n in e.findall('nd')])
        elif e.tag == 'relation' and ('building' in t or 'natural' in t or 'leisure' in t or 'landuse' in t or 'waterway' in t): rels[e.get('id')] = (t, [(m.get('ref'), m.get('role')) for m in e.findall('member') if m.get('type') == 'way'])
wanted = {'highway', 'building', 'building:part', 'railway', 'waterway', 'natural', 'leisure', 'landuse', 'amenity', 'tourism'}
members = {r for _, ms in rels.values() for r, _ in ms}
used, out = {}, []
def number(n): return used.setdefault(n, len(used))
for i, (t, ns) in ways.items():
    if (wanted & t.keys() or i in members) and len(ns) > 1: out.append([i, t, [number(n) for n in ns if n in nodes]])
points = [n for n, (_, _, t) in nodes.items() if t.get('highway') in ('traffic_signals', 'crossing', 'bus_stop') or t.get('railway') or t.get('amenity') or t.get('shop') or t.get('tourism')]
for n in points: number(n)
data = {'nodes': [[round(nodes[n][0], 7), round(nodes[n][1], 7)] for n in used], 'tags': {used[n]: nodes[n][2] for n in points}, 'ways': out, 'relations': [[t, [[r, role] for r, role in ms if r in ways]] for t, ms in rels.values()]}
with gzip.open(sys.argv[2], 'wt', encoding='utf8') as f: json.dump(data, f, ensure_ascii=False, separators=(',', ':'))
print(len(data['nodes']), 'nodes', len(out), 'ways', len(data['relations']), 'relations')
