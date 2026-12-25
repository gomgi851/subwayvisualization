"""위경도 -> 도면 좌표(메르카토르, 서울 기준 축척). build.py와 land.py가 함께 쓴다."""
import math
KM = 16.2     # 서울 부근의 도면 단위/km
R = 6378.137 * math.cos(math.radians(37.56)) * KM
_m = lambda lat: math.log(math.tan(math.pi/4 + math.radians(lat)/2))
def P(lon, lat): return (math.radians(lon - 126.985) * R + 390, (_m(37.561) - _m(lat)) * R + 345)
def geom(m): return [P(p['lon'], p['lat']) for p in m['geometry'] if p]
