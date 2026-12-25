# 수도권 지하철
수도권 지하철 24개 노선을 실제 선로 위치와 공식 노선도 사이에서 버튼 하나로 오가는 지도입니다.

빌드 없이 동작합니다. `python -m http.server` 로 열면 됩니다.

## 데이터
- 선로, 해안선, 시도 경계: © [OpenStreetMap contributors](https://www.openstreetmap.org/copyright), ODbL. `data/`의 파생 데이터도 ODbL을 따릅니다.
- 노선도 배치: 서울교통공사 공식 노선도(2025.9), 서울 열린데이터광장 OA-22535
- 글꼴: Pretendard (SIL OFL 1.1)

`data/`는 `tools/land.py`, `tools/build.py` 순서로 만듭니다. 내려받은 원본(`tools/osm/`)은 커서 저장소에 넣지 않았습니다.
