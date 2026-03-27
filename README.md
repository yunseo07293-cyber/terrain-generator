# ⛰️ 3D 절차적 지형 생성기

Simplex Noise + fBm(Fractal Brownian Motion)을 활용한 절차적 3D 지형 생성기입니다.

## 기능

- Simplex Noise 기반 절차적 지형 생성
- 실시간 파라미터 조절 (높이, 복잡도, 옥타브, 해수면)
- 높이 기반 자동 색상 매핑 (바다 → 해변 → 초원 → 숲 → 바위 → 설산)
- 반투명 수면 + 출렁임 애니메이션
- 와이어프레임 모드
- 랜덤 시드로 새 지형 생성
- 마우스 드래그 회전 / 휠 줌
- 자동 회전 토글

## 시작하기

```bash
cd 취미생활/terrain-generator
npm install
npm run dev
```

브라우저에서 `http://localhost:3001` 으로 접속하면 됩니다.

## 핵심 알고리즘

### Simplex Noise
Perlin Noise의 개선 버전. 격자 기반이 아닌 심플렉스(삼각형) 기반으로 더 자연스러운 노이즈를 생성한다.

### fBm (Fractal Brownian Motion)
여러 주파수(옥타브)의 노이즈를 합성하여 자연스러운 프랙탈 패턴을 만든다.
- **옥타브**: 합성할 노이즈 레이어 수 (높을수록 디테일 증가)
- **Lacunarity**: 옥타브 간 주파수 증가 비율 (기본 2.0)
- **Persistence**: 옥타브 간 진폭 감소 비율 (기본 0.5)

## 기술 스택

- **Three.js** — 3D 렌더링
- **Simplex Noise** — 직접 구현 (src/noise.js)
- **Vite** — 빌드 도구

## 프로젝트 구조

```
terrain-generator/
├── index.html
├── package.json
├── vite.config.js
└── src/
    ├── main.js       # Three.js 씬 + 지형 생성 로직
    ├── noise.js       # Simplex Noise & fBm 구현
    └── style.css      # UI 스타일
```

## 확장 아이디어

- 나무, 바위 등 오브젝트 배치
- LOD (Level of Detail) — 무한 지형
- 노멀맵 / 텍스처 매핑
- 날씨 효과 (비, 눈, 안개)
- 지형 위를 걷는 1인칭 카메라
- 지형 데이터 export (heightmap PNG)
