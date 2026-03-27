import * as THREE from 'three';
import { seed, fbm } from './noise.js';
import { searchLocation, fetchElevationData } from './realterrain.js';

// ─── 전역 상태 ───
let scene, camera, renderer;
let terrainMesh, waterMesh;
let autoRotate = true;
let wireframe = false;
let clock = new THREE.Clock();

// 모드: 'procedural' 또는 'real'
let mode = 'procedural';
let realTerrainData = null; // { elevations, minElev, maxElev }
let realTerrainLocation = null; // { name, lat, lon }
let elevScale = 1.5;
let realZoom = 11;

// 파라미터
let params = {
  height: 3,
  frequency: 1.5,
  octaves: 5,
  waterLevel: 0.2,
};

// 카메라 컨트롤
let cameraAngleX = 0.6;
let cameraAngleY = 0;
let cameraDistance = 22;
let targetAngleX = cameraAngleX;
let targetAngleY = cameraAngleY;
let targetDistance = cameraDistance;
let isDragging = false;
let lastMouse = { x: 0, y: 0 };

const GRID_SIZE = 200; // 지형 해상도
const TERRAIN_SIZE = 20;

// ─── 색상 맵 (높이 기반) ───
function getTerrainColor(height, waterLevel) {
  const h = height;
  const w = waterLevel;

  if (h < w - 0.3) return new THREE.Color(0x1a3a5c); // 깊은 바다
  if (h < w - 0.05) return new THREE.Color(0x2a5a7c); // 얕은 바다
  if (h < w + 0.05) return new THREE.Color(0xc2b280); // 모래/해변
  if (h < w + 0.8) return new THREE.Color(0x4a8c3f); // 초원
  if (h < w + 1.5) return new THREE.Color(0x2d6b2e); // 숲
  if (h < w + 2.5) return new THREE.Color(0x6b5b4a); // 바위산
  if (h < w + 3.5) return new THREE.Color(0x8a7d6d); // 높은 산
  return new THREE.Color(0xe8e8f0); // 설산
}

// ─── 지형 생성 ───
function generateTerrain() {
  if (terrainMesh) {
    scene.remove(terrainMesh);
    terrainMesh.geometry.dispose();
    terrainMesh.material.dispose();
  }

  const geo = new THREE.PlaneGeometry(
    TERRAIN_SIZE, TERRAIN_SIZE,
    GRID_SIZE, GRID_SIZE
  );
  geo.rotateX(-Math.PI / 2);

  const positions = geo.attributes.position;
  const colors = new Float32Array(positions.count * 3);

  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    const z = positions.getZ(i);

    // fBm 노이즈로 높이 계산
    const nx = x / TERRAIN_SIZE * params.frequency;
    const nz = z / TERRAIN_SIZE * params.frequency;
    let h = fbm(nx, nz, params.octaves) * params.height;

    // 가장자리로 갈수록 낮아지도록 (섬 효과)
    const dx = x / (TERRAIN_SIZE / 2);
    const dz = z / (TERRAIN_SIZE / 2);
    const edgeFalloff = 1 - Math.pow(Math.max(Math.abs(dx), Math.abs(dz)), 2.5);
    h *= Math.max(0, edgeFalloff);

    positions.setY(i, h);

    // 색상 매핑
    const color = getTerrainColor(h, params.waterLevel);
    colors[i * 3] = color.r;
    colors[i * 3 + 1] = color.g;
    colors[i * 3 + 2] = color.b;
  }

  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.85,
    metalness: 0.05,
    flatShading: true,
    wireframe: wireframe,
  });

  terrainMesh = new THREE.Mesh(geo, mat);
  scene.add(terrainMesh);

  updateWater();
}

// ─── 슬라이더 UI 동기화 헬퍼 ───
function syncSliderUI(id, param) {
  const slider = document.getElementById(`${id}-slider`);
  const valEl = document.getElementById(`${id}-val`);
  if (slider && valEl) {
    slider.value = params[param];
    const v = params[param];
    valEl.textContent = Number.isInteger(v) ? v : v.toFixed(1);
  }
}

function resetSlidersForRealTerrain() {
  params.height = 5;
  params.frequency = 0.5;
  params.octaves = 1;
  params.waterLevel = 0;
  syncSliderUI('height', 'height');
  syncSliderUI('frequency', 'frequency');
  syncSliderUI('octaves', 'octaves');
  syncSliderUI('water', 'waterLevel');
}

function resetSlidersForProcedural() {
  params.height = 3;
  params.frequency = 1.5;
  params.octaves = 5;
  params.waterLevel = 0.2;
  syncSliderUI('height', 'height');
  syncSliderUI('frequency', 'frequency');
  syncSliderUI('octaves', 'octaves');
  syncSliderUI('water', 'waterLevel');
}

// ─── 실제 지형 렌더링 ───
function generateRealTerrain() {
  if (!realTerrainData) return;

  if (terrainMesh) {
    scene.remove(terrainMesh);
    terrainMesh.geometry.dispose();
    terrainMesh.material.dispose();
  }

  const geo = new THREE.PlaneGeometry(
    TERRAIN_SIZE, TERRAIN_SIZE,
    GRID_SIZE, GRID_SIZE
  );
  geo.rotateX(-Math.PI / 2);

  const positions = geo.attributes.position;
  const vertexColors = new Float32Array(positions.count * 3);
  const { elevations, colors: satColors, minElev, maxElev } = realTerrainData;

  // 높이 스케일: maxElev 기준으로 params.height * elevScale 만큼
  const heightScale = (params.height * elevScale) / (maxElev || 1);

  const segments = GRID_SIZE + 1;

  const noiseStrength = params.frequency;
  const noiseOctaves = params.octaves;
  const hasSatColors = satColors && satColors.length > 0;

  for (let i = 0; i < positions.count; i++) {
    const row = Math.floor(i / segments);
    const col = i % segments;

    const ex = Math.floor((col / GRID_SIZE) * (GRID_SIZE - 1));
    const ey = Math.floor((row / GRID_SIZE) * (GRID_SIZE - 1));
    const elevIdx = ey * GRID_SIZE + ex;

    const rawElev = elevations[elevIdx] || 0;

    // 해발 0m 기준으로 렌더링 (양수 = 위, 음수 = 아래)
    let h = rawElev * heightScale;

    // 복잡도: 절차적 노이즈로 디테일 추가
    if (noiseStrength > 0) {
      const x = positions.getX(i);
      const z = positions.getZ(i);
      const nx = x / TERRAIN_SIZE * 3;
      const nz = z / TERRAIN_SIZE * 3;
      const noiseVal = fbm(nx, nz, noiseOctaves) * noiseStrength * 0.3;
      const normalizedElev = Math.max(0, rawElev) / (maxElev || 1);
      h += noiseVal * normalizedElev;
    }

    positions.setY(i, h);

    // 위성 이미지 색상 사용, 없으면 고도 기반 폴백
    if (hasSatColors) {
      const ci = elevIdx * 3;
      vertexColors[i * 3] = satColors[ci];
      vertexColors[i * 3 + 1] = satColors[ci + 1];
      vertexColors[i * 3 + 2] = satColors[ci + 2];
    } else {
      const color = getRealTerrainColor(rawElev);
      vertexColors[i * 3] = color.r;
      vertexColors[i * 3 + 1] = color.g;
      vertexColors[i * 3 + 2] = color.b;
    }
  }

  geo.setAttribute('color', new THREE.BufferAttribute(vertexColors, 3));
  geo.computeVertexNormals();

  const mat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.02,
    flatShading: false, // 위성 색상은 스무스 셰이딩이 더 자연스러움
    wireframe: wireframe,
  });

  terrainMesh = new THREE.Mesh(geo, mat);
  scene.add(terrainMesh);

  // 해수면: Y=0이 해발 0m, waterLevel 슬라이더로 미세 조정
  const waterY = params.waterLevel * 0.3;
  if (waterMesh) {
    waterMesh.visible = true;
    waterMesh.position.y = waterY;
  } else {
    updateWater();
    if (waterMesh) waterMesh.position.y = waterY;
  }
}

// 실제 고도 기반 색상 (미터 단위)
function getRealTerrainColor(elevMeters) {
  if (elevMeters < -100) return new THREE.Color(0x1a3a5c);  // 깊은 바다
  if (elevMeters < 0) return new THREE.Color(0x2a5a7c);     // 얕은 바다
  if (elevMeters < 5) return new THREE.Color(0xc2b280);     // 해변
  if (elevMeters < 300) return new THREE.Color(0x4a8c3f);   // 저지대 초원
  if (elevMeters < 800) return new THREE.Color(0x3a7a35);   // 언덕
  if (elevMeters < 1500) return new THREE.Color(0x2d6b2e);  // 숲
  if (elevMeters < 2500) return new THREE.Color(0x5a7a4a);  // 고산 초원
  if (elevMeters < 3500) return new THREE.Color(0x6b5b4a);  // 바위산
  if (elevMeters < 5000) return new THREE.Color(0x8a7d6d);  // 높은 산
  return new THREE.Color(0xe8e8f0);                          // 설산
}

// ─── 수면 ───
function updateWater() {
  if (waterMesh) {
    waterMesh.position.y = params.waterLevel;
    return;
  }

  const waterGeo = new THREE.PlaneGeometry(TERRAIN_SIZE * 1.2, TERRAIN_SIZE * 1.2);
  waterGeo.rotateX(-Math.PI / 2);

  const waterMat = new THREE.MeshStandardMaterial({
    color: 0x3388bb,
    transparent: true,
    opacity: 0.55,
    roughness: 0.2,
    metalness: 0.3,
  });

  waterMesh = new THREE.Mesh(waterGeo, waterMat);
  waterMesh.position.y = params.waterLevel;
  scene.add(waterMesh);
}

// ─── 씬 초기화 ───
function init() {
  scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0a0c14);
  scene.fog = new THREE.FogExp2(0x0a0c14, 0.02);

  camera = new THREE.PerspectiveCamera(
    45, window.innerWidth / window.innerHeight, 0.1, 200
  );
  updateCameraPosition();

  renderer = new THREE.WebGLRenderer({
    canvas: document.getElementById('canvas'),
    antialias: true,
  });
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;

  // 조명
  const dirLight = new THREE.DirectionalLight(0xfff0dd, 1.8);
  dirLight.position.set(8, 12, 5);
  dirLight.castShadow = true;
  scene.add(dirLight);

  const fillLight = new THREE.DirectionalLight(0x88aacc, 0.4);
  fillLight.position.set(-5, 3, -5);
  scene.add(fillLight);

  scene.add(new THREE.AmbientLight(0x334455, 0.5));

  // 지형 생성
  generateTerrain();
  setupUI();
  setupEvents();
  animate();
}

// ─── 카메라 ───
function updateCameraPosition() {
  camera.position.x = cameraDistance * Math.sin(cameraAngleY) * Math.cos(cameraAngleX);
  camera.position.y = cameraDistance * Math.sin(cameraAngleX);
  camera.position.z = cameraDistance * Math.cos(cameraAngleY) * Math.cos(cameraAngleX);
  camera.lookAt(0, 0, 0);
}

// ─── UI ───
function setupUI() {
  const sliders = [
    { id: 'height', param: 'height' },
    { id: 'frequency', param: 'frequency' },
    { id: 'octaves', param: 'octaves' },
    { id: 'water', param: 'waterLevel' },
  ];

  sliders.forEach(({ id, param }) => {
    const slider = document.getElementById(`${id}-slider`);
    const valEl = document.getElementById(`${id}-val`);

    slider.addEventListener('input', (e) => {
      const v = parseFloat(e.target.value);
      params[param] = v;
      valEl.textContent = Number.isInteger(v) ? v : v.toFixed(1);
      if (mode === 'real') {
        generateRealTerrain();
      } else {
        generateTerrain();
      }
    });
  });

  document.getElementById('toggle-wire').addEventListener('click', (e) => {
    wireframe = !wireframe;
    e.target.textContent = wireframe ? 'ON' : 'OFF';
    e.target.classList.toggle('active', wireframe);
    if (terrainMesh) terrainMesh.material.wireframe = wireframe;
  });

  document.getElementById('toggle-rotate').addEventListener('click', (e) => {
    autoRotate = !autoRotate;
    e.target.textContent = autoRotate ? 'ON' : 'OFF';
    e.target.classList.toggle('active', autoRotate);
  });

  document.getElementById('btn-regenerate').addEventListener('click', () => {
    seed(Date.now());
    generateTerrain();
  });

  // ─── 검색 UI ───
  const searchInput = document.getElementById('location-input');
  const btnSearch = document.getElementById('btn-search');
  const searchResults = document.getElementById('search-results');
  const searchStatus = document.getElementById('search-status');
  const realControls = document.getElementById('real-terrain-controls');
  const infoPanel = document.getElementById('info-panel');

  async function doSearch() {
    const query = searchInput.value.trim();
    if (!query) return;

    searchResults.innerHTML = '';
    searchStatus.className = '';
    searchStatus.innerHTML = '<span class="loading-spinner"></span>검색 중...';

    try {
      const results = await searchLocation(query);
      searchStatus.textContent = '';
      searchResults.innerHTML = '';

      results.forEach((result) => {
        const item = document.createElement('div');
        item.className = 'search-result-item';
        // 이름이 너무 길면 잘라서 표시
        const shortName = result.name.length > 60
          ? result.name.substring(0, 60) + '...'
          : result.name;
        item.textContent = shortName;
        item.title = result.name;
        item.addEventListener('click', () => loadRealTerrain(result));
        searchResults.appendChild(item);
      });
    } catch (err) {
      searchStatus.className = 'error';
      searchStatus.textContent = err.message;
    }
  }

  btnSearch.addEventListener('click', doSearch);
  searchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') doSearch();
  });

  async function loadRealTerrain(location) {
    searchResults.innerHTML = '';
    searchStatus.className = '';
    searchStatus.innerHTML = '<span class="loading-spinner"></span>지형 데이터 로딩 중...';

    try {
      const data = await fetchElevationData(location.lat, location.lon, GRID_SIZE, realZoom);
      realTerrainData = data;
      realTerrainLocation = location;
      mode = 'real';

      // 슬라이더를 실제 지형용 기본값으로 리셋
      resetSlidersForRealTerrain();
      generateRealTerrain();

      // UI 업데이트
      searchStatus.textContent = '';
      realControls.style.display = 'block';

      // 정보 패널 표시
      const shortName = location.name.split(',').slice(0, 2).join(', ');
      infoPanel.style.display = 'block';
      document.getElementById('info-location').textContent = shortName;
      document.getElementById('info-elevation').textContent =
        `고도: ${Math.round(data.minElev)}m ~ ${Math.round(data.maxElev)}m`;

      // 타이틀 변경
      document.getElementById('subtitle-text').textContent = shortName;

    } catch (err) {
      searchStatus.className = 'error';
      searchStatus.textContent = '지형 로드 실패: ' + err.message;
    }
  }

  // 높이 배율 슬라이더
  const elevScaleSlider = document.getElementById('elev-scale-slider');
  const elevScaleVal = document.getElementById('elev-scale-val');
  elevScaleSlider.addEventListener('input', (e) => {
    elevScale = parseFloat(e.target.value);
    elevScaleVal.textContent = elevScale.toFixed(1);
    if (mode === 'real') generateRealTerrain();
  });

  // 줌 레벨 슬라이더
  const zoomSlider = document.getElementById('zoom-slider');
  const zoomVal = document.getElementById('zoom-val');
  zoomSlider.addEventListener('input', async (e) => {
    realZoom = parseInt(e.target.value);
    zoomVal.textContent = realZoom;
    if (mode === 'real' && realTerrainLocation) {
      searchStatus.innerHTML = '<span class="loading-spinner"></span>줌 레벨 변경 중...';
      try {
        const data = await fetchElevationData(
          realTerrainLocation.lat, realTerrainLocation.lon, GRID_SIZE, realZoom
        );
        realTerrainData = data;
        generateRealTerrain();
        searchStatus.textContent = '';
        document.getElementById('info-elevation').textContent =
          `고도: ${Math.round(data.minElev)}m ~ ${Math.round(data.maxElev)}m`;
      } catch (err) {
        searchStatus.className = 'error';
        searchStatus.textContent = '줌 변경 실패: ' + err.message;
      }
    }
  });

  // 절차적 생성으로 돌아가기
  document.getElementById('btn-back-procedural').addEventListener('click', () => {
    mode = 'procedural';
    realTerrainData = null;
    realTerrainLocation = null;
    realControls.style.display = 'none';
    infoPanel.style.display = 'none';
    document.getElementById('subtitle-text').textContent = '3D 지형 생성기';
    resetSlidersForProcedural();
    generateTerrain();
  });
}

// ─── 이벤트 ───
function setupEvents() {
  const canvas = renderer.domElement;

  canvas.addEventListener('mousedown', (e) => {
    isDragging = true;
    lastMouse.x = e.clientX;
    lastMouse.y = e.clientY;
  });

  window.addEventListener('mousemove', (e) => {
    if (!isDragging) return;
    const dx = e.clientX - lastMouse.x;
    const dy = e.clientY - lastMouse.y;
    targetAngleY -= dx * 0.005;
    targetAngleX += dy * 0.005;
    targetAngleX = Math.max(0.1, Math.min(Math.PI / 2.2, targetAngleX));
    lastMouse.x = e.clientX;
    lastMouse.y = e.clientY;
  });

  window.addEventListener('mouseup', () => { isDragging = false; });

  canvas.addEventListener('wheel', (e) => {
    e.preventDefault();
    targetDistance += e.deltaY * 0.03;
    targetDistance = Math.max(8, Math.min(50, targetDistance));
  }, { passive: false });

  // 터치
  let touchDist = null;

  canvas.addEventListener('touchstart', (e) => {
    if (e.touches.length === 1) {
      isDragging = true;
      lastMouse.x = e.touches[0].clientX;
      lastMouse.y = e.touches[0].clientY;
    } else if (e.touches.length === 2) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      touchDist = Math.sqrt(dx * dx + dy * dy);
    }
  });

  canvas.addEventListener('touchmove', (e) => {
    e.preventDefault();
    if (e.touches.length === 1 && isDragging) {
      const dx = e.touches[0].clientX - lastMouse.x;
      const dy = e.touches[0].clientY - lastMouse.y;
      targetAngleY -= dx * 0.005;
      targetAngleX += dy * 0.005;
      targetAngleX = Math.max(0.1, Math.min(Math.PI / 2.2, targetAngleX));
      lastMouse.x = e.touches[0].clientX;
      lastMouse.y = e.touches[0].clientY;
    } else if (e.touches.length === 2 && touchDist) {
      const dx = e.touches[0].clientX - e.touches[1].clientX;
      const dy = e.touches[0].clientY - e.touches[1].clientY;
      const dist = Math.sqrt(dx * dx + dy * dy);
      targetDistance -= (dist - touchDist) * 0.05;
      targetDistance = Math.max(8, Math.min(50, targetDistance));
      touchDist = dist;
    }
  }, { passive: false });

  canvas.addEventListener('touchend', () => {
    isDragging = false;
    touchDist = null;
  });

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });
}

// ─── 애니메이션 ───
function animate() {
  requestAnimationFrame(animate);

  const delta = clock.getDelta();

  // 자동 회전
  if (autoRotate && !isDragging) {
    targetAngleY += delta * 0.15;
  }

  // 스무딩
  cameraAngleX += (targetAngleX - cameraAngleX) * 0.08;
  cameraAngleY += (targetAngleY - cameraAngleY) * 0.08;
  cameraDistance += (targetDistance - cameraDistance) * 0.08;
  updateCameraPosition();

  // 수면 살짝 움직임
  if (waterMesh) {
    waterMesh.position.y = params.waterLevel + Math.sin(clock.getElapsedTime() * 0.5) * 0.02;
  }

  renderer.render(scene, camera);
}

// ─── 시작 ───
init();
