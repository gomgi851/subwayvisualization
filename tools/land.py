"""OSM 해안선 + 시도 경계 -> data/land.js(남한 땅과 섬), osm/seoul.json(서울 경계). 실행: python tools/land.py, 그다음 build.py
osm/coast.json, osm/admin.json: Overpass API (ODbL)"""
import json, math, os
import numpy as np
from shapely import STRtree
from shapely.geometry import LineString, MultiLineString, Point, Polygon
from shapely.ops import linemerge, polygonize, unary_union
from shapely.prepared import prep
from geo import P, geom
os.chdir(os.path.dirname(os.path.abspath(__file__)))
J = lambda f: json.load(open(f'osm/{f}.json', encoding='utf8'))['elements']
rel = {e['id']: e for e in J('admin')} | {e['id']: e for e in J('area') if e['type'] == 'relation'}
def area(i): return unary_union(list(polygonize(unary_union([LineString(geom(m)) for m in rel[i]['members'] if m['role'] == 'outer' and m.get('geometry')]))))
KR, IC, GG, SE = (area(i) for i in (307756, 2297419, 2306392, 2297418))
GG = GG.difference(SE).difference(IC)        # 경기도 relation의 안쪽 구멍(서울)을 뺀다
inside = prep(KR.buffer(1))

coast = [LineString(geom(e)) for e in J('coast')]
merged = linemerge(MultiLineString([c for c in coast if inside.intersects(c)]))
rings = [Polygon(c) for c in merged.geoms if c.is_ring]
open_ = [c for c in merged.geoms if not c.is_ring]
isles = [r for r in rings if not r.exterior.is_ccw and inside.contains(r.representative_point())]   # y가 아래로 자라므로 육지가 왼쪽 = 시계 방향
faces = list(polygonize(unary_union(open_ + [r.exterior for r in rings if r.area > 1e5] + [KR.boundary])))
main = [next(f for f in faces if f.contains(Point(P(127.3, 37.3))))]
land = unary_union(main + isles).buffer(0)

def tol(x, y):
    a, b = P(125.9, 38.4), P(127.95, 36.75)
    if a[0] < x < b[0] and a[1] < y < b[1]: return .4       # 수도권 25m
    if x > P(130.6, 0.1)[0] and y > P(0, 37.7)[1] - 200 and y < P(0, 37.1)[1]: return .12   # 울릉도·독도
    if y > P(0, 33.7)[1]: return 1.6                        # 제주도
    return 3.6
def thin(p):   # 자리마다 허용 오차가 다른 Douglas-Peucker
    p = np.asarray(p); T = np.array([tol(*q) for q in p]); keep = {0, len(p)-1}; st = [(0, len(p)-1)]
    if np.allclose(p[0], p[-1]) and len(p) > 3:
        k = int(np.argmax(np.hypot(*(p - p[0]).T))); keep.add(k); st = [(0, k), (k, len(p)-1)]
    while st:
        a, b = st.pop()
        if b - a < 2: continue
        d = p[b] - p[a]; q = p[a+1:b] - p[a]; L = d @ d
        f = np.clip(q @ d / L, 0, 1) if L else np.zeros(len(q)); e = np.hypot(*(q - f[:, None]*d).T) / T[a+1:b]
        k = int(np.argmax(e))
        if e[k] > 1: k += a + 1; keep.add(k); st += [(a, k), (k, b)]
    return [tuple(np.round(p[i], 2)) for i in sorted(keep)]

parts = [g for g in land.geoms if g.area > (.8 if tol(*g.representative_point().coords[0]) < 1 else 90)]   # 아주 작은 섬 제외
land = unary_union([Polygon(g.exterior, [h for h in g.interiors if Polygon(h).area > 90]) for g in parts])
split = [land.intersection(a) for a in (SE, IC, GG)]
arcs = linemerge(unary_union([land.boundary] + [s.boundary for s in split]))
new = [LineString(q) for q in (thin(a.coords) for a in arcs.geoms) if len(q) > 2 or q[0] != q[1]]
cells = list(polygonize(unary_union(new)))
where = [prep(s) for s in split]; whole = prep(land); sort = [[], [], [], []]
for c in cells:
    q = c.representative_point()
    if whole.contains(q): sort[next((i for i, s in enumerate(where) if s.contains(q)), 3)].append(c)
seoul, incheon, gyeonggi, rest = (unary_union(s) for s in sort)
total = unary_union([seoul, incheon, gyeonggi, rest])
seoul = max(getattr(seoul, 'geoms', [seoul]), key=lambda g: g.area)
json.dump([list(q) for q in seoul.exterior.coords], open('osm/seoul.json', 'w'))

def enc(g):   # 고리마다 [x0,y0,dx,dy,...], 1/20 단위 정수
    o = []
    for p in getattr(g, 'geoms', [g]):
        for r in [p.exterior, *p.interiors]:
            c = [(round(x*20), round(y*20)) for x, y in r.coords][:-1]; f = [*c[0]]
            for a, b in zip(c, c[1:]):
                if a != b: f += [b[0]-a[0], b[1]-a[1]]
            if len(f) >= 6: o.append(f)
    return o
metro = unary_union([seoul, incheon, gyeonggi]);
rim = prep(total.boundary.buffer(.01)); edge = linemerge(MultiLineString([a for a in new if not rim.covers(a)]))   # 바닷가를 뺀 시도 경계
def line(c):
    c = [(round(x*20), round(y*20)) for x, y in c.coords]; f = [*c[0]]
    for a, b in zip(c, c[1:]): f += [b[0]-a[0], b[1]-a[1]]
    return f
a = P(124.55, 38.65); z = P(131.95, 33.05)
D = dict(land=enc(total), metro=enc(metro), border=[line(c) for c in getattr(edge, 'geoms', [edge])], view=[round(v) for v in (*a, *z)],
         names=[[n, *map(round, P(*q), (1, 1))] for n, q in {'인천': (126.42, 37.69), '경기도': (127.45, 37.86), '제주도': (126.55, 33.26), '울릉도': (130.865, 37.5), '독도': (131.8665, 37.2415)}.items()])
open('../data/land.js', 'w', encoding='utf8').write('// 생성 파일: tools/land.py. (c) OpenStreetMap contributors, ODbL\nwindow.LAND=' + json.dumps(D, ensure_ascii=False, separators=(',', ':')) + ';\n')

# ---- 점검 ----
U = 16.2**2
for n, g, lo, hi in (('서울', seoul, 595, 615), ('인천(육지)', incheon, 950, 1120), ('경기(육지)', gyeonggi, 9900, 10500)):
    print(n, round(g.area/U), 'km2', '' if lo < g.area/U < hi else '!! 면적 이상')
for n, q in {'제주도': (126.55, 33.38), '울릉도': (130.865, 37.5), '독도 동도': (131.8697, 37.2393), '독도 서도': (131.8645, 37.2420), '백령도': (124.67, 37.95), '강화도': (126.43, 37.7), '고성': (128.45, 38.4), '부산': (129.05, 35.2), '거제도': (128.62, 34.87), '진도': (126.26, 34.47)}.items():
    if total.distance(Point(P(*q))) > 1: print('!! 빠진 땅', n)
for n, q in {'평양': (125.75, 39.03), '개성': (126.56, 37.97), '해주': (125.7, 38.05)}.items():
    if total.distance(Point(P(*q))) < 1: print('!! 들어가면 안 되는 땅', n)
print('섬 포함 조각', len(getattr(total, 'geoms', [0])), '점', sum(len(r)//2 for k in ('land', 'metro', 'border') for r in D[k]), os.path.getsize('../data/land.js')//1024, 'KB')
