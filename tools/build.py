"""실제 선로(OSM) + 서울시 공식 노선도 PDF -> data/subway.js. 실행: python tools/build.py
osm/lines.json, osm/area.json: Overpass API (ODbL). osm/official.pdf: 서울 열린데이터광장 OA-22535 국문노선도 2025-09-29"""
import heapq, json, math, re, os
import pymupdf
from shapely.geometry import Polygon, LineString, Point
from shapely.ops import unary_union, polygonize
from geo import KM, P, geom
os.chdir(os.path.dirname(os.path.abspath(__file__)))
J = lambda f: json.load(open(f'osm/{f}.json', encoding='utf8'))['elements']
area = J('area'); els = J('lines')
names = {e['id']: e.get('tags', {}).get('name', '') for e in els if e['type'] == 'node'}
rels = {e['id']: e for e in els if e['type'] == 'relation'}
SC = .36      # 노선도 PDF 단위 -> 도면 단위 (정사각형 한 변 918)
def clean(n):
    n = re.sub(r'\s*\(.*?\)', '', n).strip()
    return {'총신대입구': '총신대입구(이수)', '이수': '총신대입구(이수)', '시청·용인대': '시청·용인대'}.get(n, n)

SEOUL = Polygon(json.load(open('osm/seoul.json')))   # land.py가 만든다: 시도 경계와 같은 선

def cum(p):
    c = [0]
    for a, b in zip(p, p[1:]): c.append(c[-1] + math.dist(a, b))
    return c
def at(p, c, d):
    d = max(0, min(c[-1], d))
    for i in range(1, len(p)):
        if d <= c[i]:
            f = (d - c[i-1]) / ((c[i] - c[i-1]) or 1)
            return (p[i-1][0] + (p[i][0]-p[i-1][0])*f, p[i-1][1] + (p[i][1]-p[i-1][1])*f)
    return p[-1]
def near(a, b, q):  # 선분 ab 위에서 q에 가장 가까운 점: (거리, a로부터 길이)
    L = math.dist(a, b); d = max(0, min(L, ((q[0]-a[0])*(b[0]-a[0]) + (q[1]-a[1])*(b[1]-a[1])) / L))
    return math.dist(q, (a[0]+(b[0]-a[0])*d/L, a[1]+(b[1]-a[1])*d/L)), d
def sub(p, a, b):
    c = cum(p)
    return [at(p, c, a)] + [q for q, d in zip(p, c) if a + 1e-6 < d < b - 1e-6] + [at(p, c, b)]
def pair(g, s):
    """두 선의 꼭짓점을 모두 살려 같은 개수의 점으로 맞춘다."""
    cg, cs = cum(g), cum(s); lg, ls = cg[-1] or 1, cs[-1] or 1
    t = sorted({round(v / lg, 4) for v in cg} | {round(v / ls, 4) for v in cs} | {0, 1})
    return [at(g, cg, v * lg) for v in t], [at(s, cs, v * ls) for v in t]

def resample(p, n): c = cum(p); return [at(p, c, c[-1]*i/(n-1)) for i in range(n)]
class Track:
    """relation의 way들을 그래프로 묶고 역과 역 사이 최단 선로를 찾는다."""
    def __init__(s, r, pts):
        ways = [geom(m) for m in r['members'] if m['type'] == 'way' and 'platform' not in m['role']]
        key = lambda q: (round(q[0], 3), round(q[1], 3)); ways = [[key(q) for q in w] for w in ways]
        s.snap = []
        for q in pts:                       # 역을 가장 가까운 선분에 꽂는다
            e, d, wi, j = min((*near(w[j-1], w[j], q), wi, j) for wi, w in enumerate(ways) for j in range(1, len(w)) if w[j-1] != w[j])
            w = ways[wi]; v = key(at([w[j-1], w[j]], [0, math.dist(w[j-1], w[j])], d))
            if v != w[j-1] and v != w[j]: w.insert(j, v)
            s.snap.append(v)
            if e > 3: print('!! 선로에서 먼 역', r['tags']['name'], q, round(e, 2))
        s.adj = {}
        def link(u, v, c):
            s.adj.setdefault(u, {})[v] = c; s.adj.setdefault(v, {})[u] = c
        for w in ways:
            for u, v in zip(w, w[1:]):
                if u != v: link(u, v, math.dist(u, v))
        ends = {w[k] for w in ways for k in (0, -1)}
        for u in ends:                      # 끊긴 way 끝끼리 짧게 이어준다
            for v in ends:
                if u < v and math.dist(u, v) < 6 and v not in s.adj[u]: link(u, v, math.dist(u, v) * 4)
    def path(s, a, b):
        pq, seen, prev = [(0, a, None)], {}, {}
        while pq:
            d, u, pr = heapq.heappop(pq)
            if u in seen: continue
            seen[u] = d; prev[u] = pr
            if u == b: break
            for v, c in s.adj[u].items():
                if v not in seen: heapq.heappush(pq, (d + c, v, u))
        if b not in seen: return None
        o = [b]
        while prev[o[-1]]: o.append(prev[o[-1]])
        return o[::-1]

# ---- 공식 노선도 ----
draw = pymupdf.open('osm/official.pdf')[0].get_drawings()
rgb = lambda v: tuple(round(q * 255) for q in v) if v else None
def flat_pdf(ids):
    o = []
    for i in ids:
        for it in draw[i]['items']:
            if it[0] == 'l': q = it[1:3]
            elif it[0] == 'c':
                a, b, c, d = it[1:5]; q = [a*(1-t)**3 + b*3*t*(1-t)**2 + c*3*t*t*(1-t) + d*t**3 for t in [k/8 for k in range(9)]]
            else: continue
            for z in q:
                z = (z.x * SC, z.y * SC)
                if not o or math.dist(o[-1], z) > .02: o.append(z)
    return o
marks = []    # (색, 위치): 일반역의 흰 점, 환승역의 색 점
for i, x in enumerate(draw):
    if not 253 < i < 9500 or not x.get('fill'): continue
    r = x['rect']; w = max(r.width, r.height); q = ((r.x0+r.x1)/2*SC, (r.y0+r.y1)/2*SC)
    if x['type'] == 'fs' and 4 < w < 8: marks.append((rgb(x['color']), q))
    elif x['type'] == 'f' and 8 < w < 12.5 and abs(r.width - r.height) < .6: marks.append((rgb(x['fill']), q))
def project(p, q):
    best = (1e9, 0); c = 0
    for a, b in zip(p, p[1:]):
        L = math.dist(a, b)
        if not L: continue
        e, d = near(a, b, q); best = min(best, (e, c + d)); c += L
    return best

# id, 이름, 기호, 색, PDF 선 번호, OSM relation(-면 역방향, 튜플이면 이어 붙임), 시작역, 끝역
LINES = [
 ('1','1호선','1','#0052A4',[239],16851104,'인천','연천'), ('1','','','',[244,253],-8692830,'구로','신창'),
 ('1','','','',[235],4748705,'광명','금천구청'), ('1','','','',[256],-8692928,'서동탄','병점'),
 ('2','2호선','2','#00A84D',[242],4729409,None,None), ('2','','','',[240],4729408,'까치산','신도림'), ('2','','','',[243],4729406,'성수','신설동'),
 ('3','3호선','3','#EF7C1C',[238],-443803,'오금','대화'),
 ('4','4호선','4','#00A5DE',[245],(-2718884,-13938878),'오이도','진접'),
 ('5','5호선','5','#996CAC',[246],19427674,'마천','방화'), ('5','','','',[248],12497486,'강동','하남검단산'),
 ('6','6호선','6','#CD7C2F',[228],-12080315,'신내','응암'), ('6','','','',[249],-12080315,'응암','응암'),
 ('7','7호선','7','#747F00',[250],-12746498,'장암','석남'), ('8','8호선','8','#E6186C',[229],-2718901,'모란','별내'),
 ('9','9호선','9','#BDB092',[230],2718888,'개화','중앙보훈병원'),
 ('gj','경의중앙선','경의중앙','#77C4A3',[209],(-10922025,5993212,-12623856),'임진강','지평'), ('gj','','','',[236],-8667956,'가좌','서울역'),
 ('gc','경춘선','경춘','#178C72',[222],8656357,'청량리','춘천'), ('gc','','','',[205],-8656364,'상봉','광운대'),
 ('ar','공항철도','공항','#0090D2',[226],7919000,'서울역','인천공항2터미널'),
 ('gp','김포골드라인','김포골드','#AD8605',[247],-10092720,'김포공항','양촌'), ('sh','서해선','서해','#81A914',[211],16244687,'원시','일산'),
 ('sb','수인분당선','수인분당','#F5A200',[218],-11634612,'청량리','인천'), ('nb','신분당선','신분당','#D4003B',[220],12814871,'광교','신사'),
 ('gx','GTX-A','GTX-A','#9A6292',[170],18828088,'서울역','운정중앙'), ('gx','','','',[172],-17413296,'수서','동탄'),
 ('sl','신림선','신림','#6789CA',[241],-14191876,'샛강','관악산'), ('ui','우이신설선','우이신설','#B7C452',[251],-7533582,'신설동','북한산우이'),
 ('i1','인천 1호선','인천1','#7CA8D5',[216],-19425645,'송도달빛축제공원','검단호수공원'), ('i2','인천 2호선','인천2','#ED8B00',[215],-7527496,'운연','검단오류'),
 ('uj','의정부경전철','의정부','#FDA600',[204],7530880,'발곡','탑석'), ('yi','용인에버라인','용인','#56AD2D',[252],6064093,'기흥','전대·에버랜드'),
 ('gg','경강선','경강','#0054A6',[231],6462562,'판교','여주'),
]
FIX = {'ui': {'': '보문'}, 'ar': {'': '디지털미디어시티'}, 'gj': {'신촌': '신촌(경의중앙선)', '양평': '양평(경의중앙선)', '': '가좌'}}
stop_at = lambda name: next(P(m['lon'], m['lat']) for r in rels.values() for m in r['members'] if m['type'] == 'node' and names.get(m['ref']) == name)
ADD = {('sh', '곡산'): ('백마', stop_at('백마')), ('gx', '구성'): ('성남', P(127.1206, 37.3946)), ('gg', '판교'): ('성남', P(127.1206, 37.3946))}  # OSM 노선에 빠진 역: 이 역 옆에 넣는다
EXTRA = {244: [(1187, 2292), (1130, 2362)], 256: [(1130, 2362)], 218: [(1210, 2291)], 172: [(1400, 2378)]}  # 공식 PDF에서 모양이 달라 자동으로 못 잡는 역 표시
def seq_of(lid, rel):
    out = []
    for r in rel if isinstance(rel, tuple) else (rel,):
        s = [(clean(names.get(m['ref'], '')), P(m['lon'], m['lat'])) for m in rels[abs(r)]['members'] if m['type'] == 'node' and 'stop' in m['role']]
        s = [(FIX.get(lid, {}).get(n, n), q) for n, q in s]
        if lid == 'ui': s = [('삼양사거리' if n == '삼양' and i and s[i-1][0] == '삼양' else n, q) for i, (n, q) in enumerate(s)]
        if r < 0: s = s[::-1]
        have = {n for n, _ in out}; k = max((i for i, (n, _) in enumerate(s) if n in have), default=-1)
        out += s[k+1:] if out else s
    return out

# 실제로 같은 선로·통로를 쓰는 구간은 겹쳐 보이지 않게 조금 벌린다 (1 = 약 60m)
SPREAD = [('1', {'청량리', '회기'}, (-1.2, -2)), ('gj', {'청량리', '회기', '중랑', '상봉', '망우'}, (.8, 2.2)),
          ('sb', {'청량리'}, (2.4, .6)), ('gj', {'홍대입구', '서강대', '공덕'}, (.7, 1.3)), ('ar', {'홍대입구', '공덕'}, (-.7, -1.3)),
          ('sb', {'오이도', '정왕', '신길온천', '안산', '초지', '고잔', '중앙', '한대앞'}, (-1.5, 1.5)), ('sh', {'대곡', '곡산', '풍산', '일산', '능곡'}, (-1.5, -1.5))]
def spread(lid, a, b, g):
    def off(n): return next((o for l, ns, o in SPREAD if l == lid and n in ns), (0, 0))
    A, B, c = off(a), off(b), cum(g); L = c[-1] or 1
    return [(x + A[0]+(B[0]-A[0])*d/L, y + A[1]+(B[1]-A[1])*d/L) for (x, y), d in zip(g, c)]

flat = lambda p: [round(v, 2) for q in p for v in q]
lines, stations, bad = [], {}, 0
for lid, lname, sign, color, ids, rel, first, last in LINES:
    loop = first is None
    full = flat_pdf(ids); col = rgb(draw[ids[0]]['color'])
    if ids == [216]:   # 공식 PDF의 인천1호선은 부평·동수 표시와 선이 어긋나 있어 두 역을 지나게 고친다
        full = [p for p in full if p[1] > 1709*SC] + [(336*SC, 1709*SC), (240*SC, 1613*SC), (240*SC, 875*SC)]
    if loop: full = full + [full[0]] if math.dist(full[0], full[-1]) > .02 else full
    marks += [(col, (x*SC, y*SC)) for x, y in EXTRA.get(ids[0], [])]
    h = sorted((project(full, q)[1], q) for c, q in marks if c == col and project(full, q)[0] < 4.2)
    h = [m for i, m in enumerate(h) if i == 0 or m[0] - h[i-1][0] > 6.6]   # 환승 캡슐 안 겹점 제거
    seq = seq_of(lid, rel); ns = [n for n, _ in seq]
    after = [k for k in ADD if k[0] == lid]
    for k in after:
        if k[1] in ns:
            i = ns.index(k[1]); j = i if lid == 'gx' else i + 1     # GTX는 수서-구성 순이라 앞에 넣는다
            seq.insert(j, ADD[k]); ns = [n for n, _ in seq]
    if loop:                                                       # 2호선 본선: 시청 표시에 맞춰 돌린다
        seq = seq[:-1] if seq[0][0] == seq[-1][0] else seq
        k = min(range(len(h)), key=lambda i: math.dist(h[i][1], (1055*SC, 875*SC)))
        i0 = (ns.index('시청') - k) % len(seq); seq = seq[i0:] + seq[:i0]
    elif first == last: seq = [q for q in seq if q[0] in ('응암', '구산', '연신내', '독바위', '불광', '역촌')]
    else:
        i = ns.index(first); j = ns.index(last, i + 1); seq = seq[i:j+1]
    ns = [n for n, _ in seq]
    if first == last and not loop: h = [(0, full[0])] + [m for m in h if 3 < m[0]]; h = h[:6] + [(cum(full)[-1], full[-1])]
    if len(h) != len(seq):
        bad += 1; print('!! 개수 다름', lid, lname, first, last, 'PDF', len(h), 'OSM', len(seq)); print('   ', [tuple(round(v/SC) for v in q) for _, q in h]); print('   ', ns); continue
    c = cum(full); pos = [d for d, _ in h]
    sp = [sub(full, a, b) for a, b in zip(pos, pos[1:])]
    if loop: sp.append(sub(full, pos[-1], c[-1])[:-1] + sub(full, 0, pos[0])); seq = seq + [seq[0]]; ns.append(ns[0])
    joint = {'type': 'relation', 'tags': {'name': lid + str(first)}, 'members': [m for r in (rel if isinstance(rel, tuple) else (rel,)) for m in rels[abs(r)]['members']]}
    tr = Track(joint, [q for _, q in seq]); gs = []
    for i in range(len(seq) - 1):
        p = tr.path(tr.snap[i], tr.snap[i+1])
        if not p: print('!! 선로 끊김', lid, ns[i], ns[i+1]); p = [tr.snap[i], tr.snap[i+1]]
        gs.append(list(LineString(spread(lid, ns[i], ns[i+1], p)).simplify(.3).coords))
    edges = [pair(g, s) for g, s in zip(gs, sp)]
    li = next((i for i, l in enumerate(lines) if l['id'] == lid), None)
    if li is None: lines.append(dict(id=lid, name=lname, sign=sign, color=color, paths=[])); li = len(lines) - 1
    ps = []
    for k, n in enumerate(ns):
        g = edges[k][0][0] if k < len(edges) else edges[-1][0][-1]; s = edges[k][1][0] if k < len(edges) else edges[-1][1][-1]
        ps.append(dict(n=n, g=flat([g]), s=flat([s])))
        st = stations.setdefault(n, dict(n=n, dots=[]))
        if not any(d['l'] == li and math.dist(d['s'], s) < 9 for d in st['dots']): st['dots'].append(dict(l=li, g=flat([g]), s=flat([s])))
    lines[li]['paths'].append(dict(stops=ps, edges=[dict(g=flat(g), s=flat(s)) for g, s in edges], loop=loop))

# ---- 한강: 공식 노선도의 양쪽 물가 <-> 실제 중심선과 폭 ----
water = [e for e in area if e.get('tags', {}).get('name') == '한강' and (e['type'] == 'relation' or e.get('tags', {}).get('natural') == 'water')]
rings = []
for e in water:
    if e['type'] == 'relation': rings += [LineString(geom(m)) for m in e['members'] if m['role'] == 'outer' and m.get('geometry')]
    else: rings.append(LineString(geom(e)))
W = unary_union([p.buffer(.05) for p in polygonize(unary_union(rings))])
river = next(geom(e) for e in area if e['id'] == 378066781)
if river[0][0] > river[-1][0]: river = river[::-1]
N = 220; cg = resample(river, N)
wid = []
for i, q in enumerate(cg):
    a, b = cg[max(0, i-1)], cg[min(N-1, i+1)]; L = math.dist(a, b); nx, ny = -(b[1]-a[1])/L, (b[0]-a[0])/L
    x = W.intersection(LineString([(q[0]-nx*22, q[1]-ny*22), (q[0]+nx*22, q[1]+ny*22)]))
    parts = [s for s in ([x] if x.geom_type == 'LineString' else getattr(x, 'geoms', [])) if s.length and s.distance(Point(q)) < 2]
    wid.append(max(s.length for s in parts) if parts else None)
med = sorted(w for w in wid if w)[len([w for w in wid if w])//2]
wid = [w or med for w in wid]; wid = [sum(wid[max(0, min(N-1, i+k))] for k in range(-3, 4))/7 for i in range(N)]
wid = [w * min(1, (N-1-i)/14) for i, w in enumerate(wid)]   # 상류 끝은 뾰족하게 마무리
A, B = [], []
for i, q in enumerate(cg):
    a, b = cg[max(0, i-1)], cg[min(N-1, i+1)]; L = math.dist(a, b); nx, ny = (b[1]-a[1])/L*wid[i]/2, -(b[0]-a[0])/L*wid[i]/2
    A.append((q[0]+nx, q[1]+ny)); B.append((q[0]-nx, q[1]-ny))          # A = 북쪽 물가
rv = flat_pdf([91]); l0 = min(range(len(rv)), key=lambda i: rv[i][0]); rv = rv[l0:] + rv[:l0]
r0 = max(range(len(rv)), key=lambda i: rv[i][0]); r1 = [i for i in range(len(rv)) if rv[i][0] > rv[r0][0] - 1]
one, two = rv[:r1[0]+1], rv[r1[-1]:][::-1]
north, south = (one, two) if sum(p[1] for p in one)/len(one) < sum(p[1] for p in two)/len(two) else (two, one)
north, south = resample(north, N), resample(south, N)
for b in (north, south): b[-1] = (2600, b[-1][1])         # 노선도 동쪽 끝은 화면 밖까지
RIVER = dict(g=flat(A + B[::-1]), s=flat(north + south[::-1]))
SS = flat_pdf([90])
def startN(p, c):
    p = p if p[0] != p[-1] else p[:-1]
    i = min(range(len(p)), key=lambda i: abs(math.atan2(p[i][0]-c[0], -(p[i][1]-c[1])))); return p[i:] + p[:i+1]
sg = list(SEOUL.exterior.coords)
if Polygon(sg).exterior.is_ccw != Polygon(SS).exterior.is_ccw: sg = sg[::-1]
EDGE = dict(zip('gs', map(flat, pair(startN(sg, (390, 345)), startN(SS, (1276*SC, 1340*SC))))))
a, b = P(126.42, 37.76), P(127.33, 37.165)
D = dict(lines=lines, stations=list(stations.values()), river=RIVER, seoul=EDGE, kmPerUnit=1/KM,
         view=dict(g=[a[0], a[1], b[0], b[1]], s=[20*SC, 30*SC, 2510*SC, 2520*SC]))
open('../data/subway.js', 'w', encoding='utf8').write('// 생성 파일: tools/build.py. 선로 (c) OpenStreetMap contributors, ODbL\nwindow.SUBWAY=' + json.dumps(D, ensure_ascii=False, separators=(',', ':')) + ';\n')

# ---- 점검 ----
for l in lines:
    for p in l['paths']:
        for e, a, b in zip(p['edges'], p['stops'], p['stops'][1:]):
            assert len(e['g']) == len(e['s'])
            d = cum(list(zip(e['g'][::2], e['g'][1::2])))[-1]/KM; q = math.dist(a['g'], b['g'])/KM
            if d > q*1.5 + .3 or d < .3 or d > 14: print('? 구간 길이', l['name'], a['n'], b['n'], round(d, 2), round(q, 2))
for s in stations.values():   # 같은 이름의 환승 점이 한쪽 도면에서만 멀면 잘못 짝지은 것
    for m, lim in (('g', 14), ('s', 21)):
        w = max(math.dist(a[m], b[m]) for a in s['dots'] for b in s['dots'])
        if w > lim: print('? 환승 거리', s['n'], m, round(w, 1), [(lines[d['l']]['id'], d[m]) for d in s['dots']])
print(len(lines), '노선', len(stations), '역(환승 묶음)', sum(len(p['stops']) for l in lines for p in l['paths']), '정차', os.path.getsize('../data/subway.js')//1024, 'KB', '불일치', bad)
