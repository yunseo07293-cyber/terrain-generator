/**
 * 실제 지형 데이터 로드 모듈
 * - Nominatim(OpenStreetMap)으로 지명 → 좌표 변환
 * - AWS Terrain Tiles(terrarium 포맷)으로 실제 고도 데이터 로드
 */

// 위도/경도 → 타일 좌표 변환
function latLonToTile(lat, lon, zoom) {
  const n = Math.pow(2, zoom);
  const x = Math.floor(((lon + 180) / 360) * n);
  const latRad = (lat * Math.PI) / 180;
  const y = Math.floor(
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n
  );
  return { x, y };
}

// 타일 좌표 → 위도/경도 (타일 좌상단)
function tileToLatLon(x, y, zoom) {
  const n = Math.pow(2, zoom);
  const lon = (x / n) * 360 - 180;
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n)));
  const lat = (latRad * 180) / Math.PI;
  return { lat, lon };
}

// 자연 지형으로 분류되는 class/type
const NATURAL_CLASSES = new Set([
  'natural', 'geological', 'waterway', 'landuse',
  'place', 'boundary', 'mountain_pass',
]);
const NATURAL_TYPES = new Set([
  'peak', 'volcano', 'ridge', 'saddle', 'cliff', 'hill',
  'mountain_range', 'mountain', 'valley', 'glacier',
  'gorge', 'canyon', 'ravine',
  'plateau', 'cape', 'peninsula', 'island', 'islet', 'archipelago',
  'bay', 'strait', 'reef', 'coastline', 'beach',
  'lake', 'river', 'waterfall', 'hot_spring', 'geyser',
  'cave_entrance', 'crater', 'rock', 'stone',
  'fell', 'heath', 'scrub', 'wetland', 'marsh',
  'wood', 'forest', 'national_park', 'nature_reserve',
  'protected_area', 'park',
  'continent', 'country', 'state', 'region', 'county',
  'city', 'town', 'village', 'hamlet', 'suburb', 'neighbourhood',
  'municipality', 'district',
]);

function isNaturalOrGeo(result) {
  const cls = result.class || '';
  const type = result.type || '';
  if (NATURAL_CLASSES.has(cls)) return true;
  if (NATURAL_TYPES.has(type)) return true;
  // place 클래스의 지역/도시도 지형 보기에 유효
  if (cls === 'place') return true;
  // boundary(행정구역)도 허용
  if (cls === 'boundary') return true;
  return false;
}

// 한국어 → 영어 지명 매핑 (Nominatim이 한국어로 못 찾는 해외 지명)
const KO_TO_EN = {
  '아마존': 'Amazon River',
  '나일강': 'Nile River',
  '미시시피강': 'Mississippi River',
  '사하라': 'Sahara Desert',
  '사하라 사막': 'Sahara Desert',
  '고비 사막': 'Gobi Desert',
  '알프스': 'Alps',
  '히말라야': 'Himalayas',
  '안데스': 'Andes',
  '로키산맥': 'Rocky Mountains',
  '킬리만자로': 'Mount Kilimanjaro',
  '마터호른': 'Matterhorn',
  '몽블랑': 'Mont Blanc',
  '데날리': 'Denali',
  '매킨리': 'Mount McKinley',
  '나이아가라': 'Niagara Falls',
  '나이아가라 폭포': 'Niagara Falls',
  '빅토리아 폭포': 'Victoria Falls',
  '마리아나 해구': 'Mariana Trench',
  '데스밸리': 'Death Valley',
  '그레이트배리어리프': 'Great Barrier Reef',
  '파타고니아': 'Patagonia',
  '피오르드': 'Fjord Norway',
  '도버 해협': 'Strait of Dover',
  '지브롤터': 'Gibraltar',
  '수에즈': 'Suez Canal',
  '파나마': 'Panama Canal',
  '갈라파고스': 'Galapagos Islands',
  '마다가스카르': 'Madagascar',
  '아이슬란드': 'Iceland',
  '그린란드': 'Greenland',
};

// Nominatim에서 지형 검색 실행
async function fetchAndFilter(query, lang) {
  const url = `https://nominatim.openstreetmap.org/search?q=${encodeURIComponent(query)}&format=json&limit=15&accept-language=${lang}`;
  const res = await fetch(url, {
    headers: { 'User-Agent': 'TerrainGenerator/1.0' },
  });
  if (!res.ok) throw new Error('검색 실패');
  const results = await res.json();
  return results.filter(isNaturalOrGeo);
}

// 지명 검색 (Nominatim) — 자연 지형/지역만 필터링
// 한국어로 결과 없으면 영어 매핑 또는 영어로 자동 재검색
export async function searchLocation(query) {
  let filtered = await fetchAndFilter(query, 'ko');

  // 한국어로 지형 결과가 없으면 영어 매핑 사전 확인 후 재시도
  if (filtered.length === 0) {
    const englishQuery = KO_TO_EN[query.trim()] || query;
    filtered = await fetchAndFilter(englishQuery, 'en');
  }

  if (filtered.length === 0) throw new Error('지형 검색 결과가 없습니다. 영어로도 검색해보세요 (예: Grand Canyon)');
  return filtered.slice(0, 5).map((r) => ({
    name: r.display_name,
    lat: parseFloat(r.lat),
    lon: parseFloat(r.lon),
  }));
}

// 이미지를 로드하고 픽셀 데이터를 반환
function loadTileImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const canvas = document.createElement('canvas');
      canvas.width = img.width;
      canvas.height = img.height;
      const ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      resolve(ctx.getImageData(0, 0, img.width, img.height));
    };
    img.onerror = () => reject(new Error(`타일 로드 실패: ${url}`));
    img.src = url;
  });
}

// terrarium 포맷 디코딩: elevation = (r * 256 + g + b / 256) - 32768
function decodeTerrarium(r, g, b) {
  return r * 256 + g + b / 256 - 32768;
}

/**
 * 실제 지형 고도 데이터 + 위성 이미지 색상을 가져옴
 */
export async function fetchElevationData(lat, lon, gridSize, zoom = 11) {
  const centerTile = latLonToTile(lat, lon, zoom);

  // 3x3 타일 그리드 로드 (고도 + 위성 이미지 동시)
  const tileGrid = 3;
  const offset = Math.floor(tileGrid / 2);
  const elevPromises = [];
  const satPromises = [];
  const tilePositions = [];

  for (let dy = -offset; dy <= offset; dy++) {
    for (let dx = -offset; dx <= offset; dx++) {
      const tx = centerTile.x + dx;
      const ty = centerTile.y + dy;

      // 고도 타일 (AWS Terrarium)
      const elevUrl = `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${zoom}/${tx}/${ty}.png`;
      elevPromises.push(loadTileImage(elevUrl).catch(() => null));

      // 위성 이미지 타일 (ESRI World Imagery)
      const satUrl = `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${zoom}/${ty}/${tx}`;
      satPromises.push(loadTileImage(satUrl).catch(() => null));

      tilePositions.push({ dx, dy });
    }
  }

  const [elevImages, satImages] = await Promise.all([
    Promise.all(elevPromises),
    Promise.all(satPromises),
  ]);

  const tileSize = 256;
  const totalPixels = tileGrid * tileSize;

  // 합쳐진 고도 맵 + 색상 맵 생성
  const fullElevation = new Float32Array(totalPixels * totalPixels);
  const fullColorR = new Uint8Array(totalPixels * totalPixels);
  const fullColorG = new Uint8Array(totalPixels * totalPixels);
  const fullColorB = new Uint8Array(totalPixels * totalPixels);

  for (let i = 0; i < elevImages.length; i++) {
    const { dx, dy } = tilePositions[i];
    const startX = (dx + offset) * tileSize;
    const startY = (dy + offset) * tileSize;

    // 고도 데이터
    const elevData = elevImages[i];
    if (elevData) {
      for (let py = 0; py < tileSize; py++) {
        for (let px = 0; px < tileSize; px++) {
          const idx = (py * tileSize + px) * 4;
          const elev = decodeTerrarium(elevData.data[idx], elevData.data[idx + 1], elevData.data[idx + 2]);
          fullElevation[(startY + py) * totalPixels + (startX + px)] = elev;
        }
      }
    }

    // 위성 이미지 색상
    const satData = satImages[i];
    if (satData) {
      for (let py = 0; py < tileSize; py++) {
        for (let px = 0; px < tileSize; px++) {
          const idx = (py * tileSize + px) * 4;
          const pixIdx = (startY + py) * totalPixels + (startX + px);
          fullColorR[pixIdx] = satData.data[idx];
          fullColorG[pixIdx] = satData.data[idx + 1];
          fullColorB[pixIdx] = satData.data[idx + 2];
        }
      }
    }
  }

  // gridSize x gridSize로 리샘플링
  const elevations = new Float32Array(gridSize * gridSize);
  const colors = new Float32Array(gridSize * gridSize * 3); // RGB (0~1)
  let minElev = Infinity;
  let maxElev = -Infinity;

  for (let gy = 0; gy < gridSize; gy++) {
    for (let gx = 0; gx < gridSize; gx++) {
      const sx = (gx / (gridSize - 1)) * (totalPixels - 1);
      const sy = (gy / (gridSize - 1)) * (totalPixels - 1);

      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(x0 + 1, totalPixels - 1);
      const y1 = Math.min(y0 + 1, totalPixels - 1);
      const fx = sx - x0;
      const fy = sy - y0;

      // 고도 보간
      const e00 = fullElevation[y0 * totalPixels + x0];
      const e10 = fullElevation[y0 * totalPixels + x1];
      const e01 = fullElevation[y1 * totalPixels + x0];
      const e11 = fullElevation[y1 * totalPixels + x1];
      const elev = e00 * (1 - fx) * (1 - fy) + e10 * fx * (1 - fy) + e01 * (1 - fx) * fy + e11 * fx * fy;

      const gi = gy * gridSize + gx;
      elevations[gi] = elev;
      if (elev < minElev) minElev = elev;
      if (elev > maxElev) maxElev = elev;

      // 색상 보간 (바이리니어)
      const ci = gi * 3;
      for (let ch = 0; ch < 3; ch++) {
        const src = ch === 0 ? fullColorR : ch === 1 ? fullColorG : fullColorB;
        const c00 = src[y0 * totalPixels + x0];
        const c10 = src[y0 * totalPixels + x1];
        const c01 = src[y1 * totalPixels + x0];
        const c11 = src[y1 * totalPixels + x1];
        const c = c00 * (1 - fx) * (1 - fy) + c10 * fx * (1 - fy) + c01 * (1 - fx) * fy + c11 * fx * fy;
        colors[ci + ch] = c / 255;
      }
    }
  }

  return { elevations, colors, minElev, maxElev };
}
