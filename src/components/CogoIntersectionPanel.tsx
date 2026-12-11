import React, {useEffect, useMemo, useState} from 'react';
import {CheckCircle2, GitCommitHorizontal, Map as MapIcon, MousePointerClick, Plus} from 'lucide-react';
import {
  BackgroundMapType,
  GisLayer,
  MapOverlayConfig,
  S5Telemetry,
  StationSetup,
  SurveyLine,
  SurveyPoint,
} from '../types/survey';
import {
  calcAzimuthAndDist,
  calcExtensionOffset,
  calcFourPointIntersection,
  calcPerpendicularPoint,
  calcPolygonArea,
  degToRad,
  formatDMS,
} from '../utils/surveyMath';
import {
  IconCadLine,
  IconCadParallel,
  IconCadRect,
  IconCogoTool,
  IconMapTool,
} from './SokurimoIcons';
import {SurveyPlanMap} from './SurveyPlanMap';

interface CogoIntersectionPanelProps {
  points: SurveyPoint[];
  lines?: SurveyLine[];
  station?: StationSetup;
  telemetry?: S5Telemetry;
  simPrism?: {x: number; y: number; z: number};
  isSimulator?: boolean;
  zone?: number;
  backgroundMap?: BackgroundMapType;
  onChangeBackgroundMap?: (bg: BackgroundMapType) => void;
  mapOverlay?: MapOverlayConfig | null;
  gisLayers?: GisLayer[];
  onSaveCalculatedPoint: (pt: Omit<SurveyPoint, 'id' | 'createdAt'>) => void;
  onCreateLine?: (line: Omit<SurveyLine, 'id'>) => void;
}

type PickSlot = 'p1' | 'p2' | 'p3' | 'p4' | 'area';

function nextCalcPointName(current: string): string {
  const m = current.match(/^(.*?)(\d+)$/);
  if (!m) return `${current}-2`;
  const num = parseInt(m[2], 10) + 1;
  return `${m[1]}${String(num).padStart(m[2].length, '0')}`;
}

const DEFAULT_STATION: StationSetup = {
  method: 'known_backsight',
  stationName: 'ST-1',
  stationX: 0,
  stationY: 0,
  stationZ: 0,
  hi: 0,
  backsightAzimuthRad: 0,
  backsightZeroOffsetRad: 0,
  isOriented: false,
};

const DEFAULT_TELEMETRY: S5Telemetry = {
  haRad: 0,
  vaRad: Math.PI / 2,
  sd: 0,
  hd: 0,
  vd: 0,
  tiltXSec: 0,
  tiltYSec: 0,
  batteryPct: 100,
  edmMode: 'STD',
  trackingMode: 'MANUAL',
  face: 1,
  prismLocked: false,
  laserPointer: false,
  tracklight: false,
  laserPlummet: false,
  isMeasuring: false,
  isSearching: false,
  isSlewing: false,
  tempC: 20,
  pressureHpa: 1013.2,
  ppm: 0,
};

export const CogoIntersectionPanel: React.FC<CogoIntersectionPanelProps> = ({
  points,
  lines = [],
  station = DEFAULT_STATION,
  telemetry = DEFAULT_TELEMETRY,
  simPrism = {x: 0, y: 0, z: 0},
  isSimulator = true,
  zone = 2,
  backgroundMap = 'gsi_pale',
  onChangeBackgroundMap,
  mapOverlay = null,
  gisLayers = [],
  onSaveCalculatedPoint,
  onCreateLine,
}) => {
  const [mode, setMode] = useState<'st' | 'four' | 'perp' | 'ext' | 'area'>('st');
  const [p1Id, setP1Id] = useState(points[0]?.id ?? '');
  const [p2Id, setP2Id] = useState(points[1]?.id ?? points[0]?.id ?? '');
  const [p3Id, setP3Id] = useState(points[2]?.id ?? points[0]?.id ?? '');
  const [p4Id, setP4Id] = useState(points[3]?.id ?? points[1]?.id ?? points[0]?.id ?? '');
  const [activePickSlot, setActivePickSlot] = useState<PickSlot>('p1');
  const [showMap, setShowMap] = useState<boolean>(true);
  const [distAlong, setDistAlong] = useState('10.000');
  const [offsetRight, setOffsetRight] = useState('0.000');

  // ST Radial Polar Coordinates (Azimuth DMS + HD + dZ -> New Point)
  const [radDeg, setRadDeg] = useState('45');
  const [radMin, setRadMin] = useState('0');
  const [radSec, setRadSec] = useState('0');
  const [radHd, setRadHd] = useState('10.000');
  const [radDz, setRadDz] = useState('0.000');

  const [saveName, setSaveName] = useState('CALC-1');
  const [areaIds, setAreaIds] = useState<string[]>([]);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  useEffect(() => {
    if (points.length === 0) {
      setP1Id('');
      setP2Id('');
      setP3Id('');
      setP4Id('');
      setAreaIds([]);
      return;
    }
    if (!points.some((p) => p.id === p1Id)) setP1Id(points[0].id);
    if (!points.some((p) => p.id === p2Id)) setP2Id((points[1] ?? points[0]).id);
    if (!points.some((p) => p.id === p3Id)) setP3Id((points[2] ?? points[0]).id);
    if (!points.some((p) => p.id === p4Id)) setP4Id((points[3] ?? points[1] ?? points[0]).id);
    setAreaIds((prev) => prev.filter((id) => points.some((p) => p.id === id)));
  }, [points, p1Id, p2Id, p3Id, p4Id]);

  const handleModeChange = (nextMode: 'st' | 'four' | 'perp' | 'ext' | 'area') => {
    setMode(nextMode);
    setActivePickSlot(nextMode === 'area' ? 'area' : 'p1');
  };

  const p1 = points.find((p) => p.id === p1Id) ?? points[0] ?? null;
  const p2 = points.find((p) => p.id === p2Id) ?? points[1] ?? points[0] ?? null;
  const p3 = points.find((p) => p.id === p3Id) ?? points[2] ?? points[0] ?? null;
  const p4 = points.find((p) => p4Id === p.id) ?? points[3] ?? points[1] ?? points[0] ?? null;

  const stResult = useMemo(() => {
    if (!p1 || !p2 || p1.id === p2.id) return null;
    const res = calcAzimuthAndDist(p1.x, p1.y, p1.z, p2.x, p2.y, p2.z);
    const grade = res.hd > 0 ? (res.vd / res.hd) * 100 : 0;
    return {...res, grade};
  }, [p1, p2]);

  const radialResult = useMemo(() => {
    if (!p1) return null;
    const azRad = degToRad(
      (parseFloat(radDeg) || 0) + (parseFloat(radMin) || 0) / 60 + (parseFloat(radSec) || 0) / 3600
    );
    const hd = parseFloat(radHd) || 0;
    const dz = parseFloat(radDz) || 0;
    return {
      x: p1.x + hd * Math.cos(azRad),
      y: p1.y + hd * Math.sin(azRad),
      z: p1.z + dz,
    };
  }, [p1, radDeg, radMin, radSec, radHd, radDz]);

  const fourPtResult = useMemo(() => {
    if (!p1 || !p2 || !p3 || !p4) return null;
    return calcFourPointIntersection(p1, p2, p3, p4);
  }, [p1, p2, p3, p4]);

  const perpResult = useMemo(() => {
    if (!p1 || !p2 || !p3) return null;
    return calcPerpendicularPoint(p1, p2, p3);
  }, [p1, p2, p3]);

  const extResult = useMemo(() => {
    if (!p1 || !p2) return null;
    return calcExtensionOffset(
      p1,
      p2,
      parseFloat(distAlong) || 0,
      parseFloat(offsetRight) || 0
    );
  }, [p1, p2, distAlong, offsetRight]);

  const areaPoints = useMemo(
    () =>
      areaIds
        .map((id) => points.find((p) => p.id === id))
        .filter((p): p is SurveyPoint => !!p),
    [areaIds, points]
  );
  const areaResult = useMemo(() => calcPolygonArea(areaPoints), [areaPoints]);

  const slotList: Array<{slot: PickSlot; label: string}> = useMemo(() => {
    if (mode === 'st') {
      return [
        {slot: 'p1', label: '始点 P1'},
        {slot: 'p2', label: '終点 P2'},
      ];
    }
    if (mode === 'four') {
      return [
        {slot: 'p1', label: '線1始点 P1'},
        {slot: 'p2', label: '線1終点 P2'},
        {slot: 'p3', label: '線2始点 P3'},
        {slot: 'p4', label: '線2終点 P4'},
      ];
    }
    if (mode === 'perp') {
      return [
        {slot: 'p1', label: '基準 P1'},
        {slot: 'p2', label: '基準 P2'},
        {slot: 'p3', label: '対象点 P3'},
      ];
    }
    if (mode === 'ext') {
      return [
        {slot: 'p1', label: '基点 P1'},
        {slot: 'p2', label: '方向 P2'},
      ];
    }
    return [{slot: 'area', label: '求積頂点'}];
  }, [mode]);

  const handlePickPointFromMap = (pt: SurveyPoint) => {
    if (mode === 'area' || activePickSlot === 'area') {
      setAreaIds((prev) =>
        prev.includes(pt.id) ? prev.filter((id) => id !== pt.id) : [...prev, pt.id]
      );
      return;
    }

    if (activePickSlot === 'p1') setP1Id(pt.id);
    else if (activePickSlot === 'p2') setP2Id(pt.id);
    else if (activePickSlot === 'p3') setP3Id(pt.id);
    else if (activePickSlot === 'p4') setP4Id(pt.id);

    const curIdx = slotList.findIndex((s) => s.slot === activePickSlot);
    if (curIdx >= 0 && slotList.length > 1) {
      const next = slotList[(curIdx + 1) % slotList.length];
      setActivePickSlot(next.slot);
    }
  };

  const pickedPointBadges = useMemo(() => {
    const map: Record<string, {label: string; color?: string}> = {};
    if (mode === 'area') {
      areaIds.forEach((id, idx) => {
        map[id] = {label: String(idx + 1), color: '#DC2626'};
      });
      return map;
    }
    const pushBadge = (id: string, lbl: string, color: string) => {
      if (!id) return;
      if (map[id]) {
        map[id] = {label: `${map[id].label}/${lbl}`, color: map[id].color};
      } else {
        map[id] = {label: lbl, color};
      }
    };
    pushBadge(p1Id, 'P1', '#0284C7');
    pushBadge(p2Id, 'P2', '#059669');
    if (mode === 'four' || mode === 'perp') {
      pushBadge(p3Id, 'P3', '#D97706');
    }
    if (mode === 'four') {
      pushBadge(p4Id, 'P4', '#DC2626');
    }
    return map;
  }, [mode, p1Id, p2Id, p3Id, p4Id, areaIds]);

  const previewLineSegments = useMemo(() => {
    const segs: Array<{
      from: {x: number; y: number};
      to: {x: number; y: number};
      dashed?: boolean;
      color?: string;
    }> = [];
    if (mode === 'st') {
      if (p1 && p2 && p1.id !== p2.id) {
        segs.push({from: p1, to: p2, color: '#0284C7'});
      }
      if (p1 && radialResult && (parseFloat(radHd) || 0) > 0) {
        segs.push({from: p1, to: radialResult, dashed: true, color: '#CA8A04'});
      }
    } else if (mode === 'four') {
      if (p1 && p2) segs.push({from: p1, to: p2, color: '#0284C7'});
      if (p3 && p4) segs.push({from: p3, to: p4, color: '#D97706'});
      if (fourPtResult && p1) segs.push({from: p1, to: fourPtResult, dashed: true, color: '#0284C7'});
      if (fourPtResult && p3) segs.push({from: p3, to: fourPtResult, dashed: true, color: '#D97706'});
    } else if (mode === 'perp') {
      if (p1 && p2) segs.push({from: p1, to: p2, color: '#0284C7'});
      if (p3 && perpResult) segs.push({from: p3, to: perpResult, dashed: true, color: '#DC2626'});
      if (p1 && perpResult) segs.push({from: p1, to: perpResult, dashed: true, color: '#0284C7'});
    } else if (mode === 'ext') {
      if (p1 && p2) segs.push({from: p1, to: p2, color: '#0284C7'});
      if (p2 && extResult) segs.push({from: p2, to: extResult, dashed: true, color: '#D97706'});
    } else if (mode === 'area' && areaPoints.length >= 2) {
      for (let i = 0; i < areaPoints.length - 1; i++) {
        segs.push({from: areaPoints[i], to: areaPoints[i + 1], color: '#DC2626'});
      }
      if (areaPoints.length >= 3) {
        segs.push({
          from: areaPoints[areaPoints.length - 1],
          to: areaPoints[0],
          dashed: true,
          color: '#DC2626',
        });
      }
    }
    return segs;
  }, [mode, p1, p2, p3, p4, radialResult, radHd, fourPtResult, perpResult, extResult, areaPoints]);

  const previewPoint = useMemo(() => {
    const label = saveName.trim() || 'CALC';
    if (mode === 'st' && radialResult && (parseFloat(radHd) || 0) > 0) {
      return {x: radialResult.x, y: radialResult.y, label};
    }
    if (mode === 'four' && fourPtResult) {
      return {x: fourPtResult.x, y: fourPtResult.y, label};
    }
    if (mode === 'perp' && perpResult) {
      return {x: perpResult.x, y: perpResult.y, label};
    }
    if (mode === 'ext' && extResult) {
      return {x: extResult.x, y: extResult.y, label};
    }
    return null;
  }, [mode, saveName, radialResult, radHd, fourPtResult, perpResult, extResult]);

  const activeSlotLabel =
    slotList.find((s) => s.slot === activePickSlot)?.label ?? slotList[0]?.label ?? '';

  const handleSave = (coord: {x: number; y: number; z: number}, code: string) => {
    const name = saveName.trim() || `CALC-${Date.now().toString().slice(-3)}`;
    onSaveCalculatedPoint({
      name,
      x: Number(coord.x.toFixed(4)),
      y: Number(coord.y.toFixed(4)),
      z: Number(coord.z.toFixed(4)),
      code,
      type: 'stakeout',
    });
    setSaveName(nextCalcPointName(name));
    setSavedNotice(`${name} を測設点として登録しました`);
    window.setTimeout(() => setSavedNotice(null), 2400);
  };

  const renderSelect = (
    slot: PickSlot,
    label: string,
    val: string,
    onChange: (v: string) => void
  ) => {
    const isActive = activePickSlot === slot;
    return (
      <div>
        <div className="flex items-center justify-between gap-1 mb-1">
          <label className="text-[11px] font-semibold text-slate-600">{label}</label>
          <button
            type="button"
            onClick={() => setActivePickSlot(slot)}
            className={`px-1.5 py-0.5 rounded text-[10px] font-extrabold border flex items-center gap-0.5 transition-colors whitespace-nowrap ${
              isActive
                ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                : 'bg-slate-100 border-slate-300 text-slate-600 hover:bg-amber-50'
            }`}
          >
            <MousePointerClick className="w-3 h-3" />
            <span>{isActive ? '図面で選択中' : '図面から選択'}</span>
          </button>
        </div>
        <select
          value={val}
          onFocus={() => setActivePickSlot(slot)}
          onChange={(e) => onChange(e.target.value)}
          className={`w-full h-11 px-2.5 rounded-xl border text-xs font-bold text-slate-900 ${
            isActive
              ? 'border-[#CA8A04] bg-[#FEFCE8] ring-2 ring-amber-200'
              : 'border-slate-300 bg-slate-50'
          }`}
        >
          {points.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} ({p.code})
            </option>
          ))}
        </select>
      </div>
    );
  };

  if (points.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-200 bg-white p-6 text-center text-xs text-slate-500">
        計算に使用できる座標点がありません。「データ交換」または「観測」から点を追加してください。
      </div>
    );
  }

  return (
    <div className="h-full flex flex-col gap-2.5">
      {/* Calculation Mode Switcher + Map Toggle */}
      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
        <div className="flex-1 min-w-0 grid grid-cols-3 sm:grid-cols-5 gap-1.5 p-1 rounded-xl bg-slate-200/75">
          {(
            [
              {id: 'st', label: 'ST・放射', icon: <IconCogoTool className="w-4 h-4 shrink-0" />},
              {id: 'four', label: '4点交点', icon: <IconCadLine className="w-4 h-4 shrink-0" />},
              {id: 'perp', label: '3点垂直', icon: <IconCadRect className="w-4 h-4 shrink-0" />},
              {id: 'ext', label: '延長・幅', icon: <IconCadParallel className="w-4 h-4 shrink-0" />},
              {id: 'area', label: '面積', icon: <IconMapTool className="w-4 h-4 shrink-0" />},
            ] as const
          ).map((m) => (
            <button
              key={m.id}
              type="button"
              onClick={() => handleModeChange(m.id)}
              className={`min-h-[40px] px-1.5 rounded-lg text-xs font-bold whitespace-nowrap flex items-center justify-center gap-1 ${
                mode === m.id
                  ? 'bg-[#FACC15] text-slate-950 font-extrabold border border-[#CA8A04] shadow-sm'
                  : 'bg-white/85 text-slate-700 hover:bg-amber-50'
              }`}
            >
              {m.icon}
              <span>{m.label}</span>
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={() => setShowMap((v) => !v)}
          className={`min-h-[44px] px-3 rounded-xl border text-xs font-extrabold flex items-center gap-1.5 whitespace-nowrap shrink-0 ${
            showMap
              ? 'bg-slate-900 border-slate-950 text-[#FEF08A]'
              : 'bg-white border-slate-300 text-slate-800 hover:bg-amber-50'
          }`}
        >
          <MapIcon className="w-4 h-4" />
          <span>{showMap ? '図面を隠す' : '図面で選択'}</span>
        </button>
      </div>

      {/* Main Responsive Split: Map Picker + COGO Form */}
      <div
        className={`flex-1 min-h-0 grid gap-2.5 ${
          showMap ? 'grid-cols-1 lg:grid-cols-12' : 'grid-cols-1'
        }`}
      >
        {showMap && (
          <div className="lg:col-span-6 xl:col-span-7 flex flex-col min-h-[235px] sm:min-h-[280px] lg:min-h-[420px]">
            <SurveyPlanMap
              points={points}
              lines={lines}
              station={station}
              telemetry={telemetry}
              simPrism={simPrism}
              stakeoutTargetId={null}
              isSimulator={isSimulator}
              zone={zone}
              backgroundMap={backgroundMap}
              onChangeBackgroundMap={onChangeBackgroundMap}
              mapOverlay={mapOverlay}
              gisLayers={gisLayers}
              hideTopToolbar={true}
              hidePointPopup={true}
              compactToolbar={true}
              pickModeLabel={
                mode === 'area'
                  ? `図面の点を順にタップして求積頂点を追加/解除 (${areaPoints.length}点選択中)`
                  : `図面の点をタップして [${activeSlotLabel}] に設定`
              }
              onPickPointOnMap={handlePickPointFromMap}
              pickedPointBadges={pickedPointBadges}
              previewLineSegments={previewLineSegments}
              previewPoint={previewPoint}
              onSelectPoint={handlePickPointFromMap}
              onMoveSimPrism={() => {}}
              onAddLine={() => {}}
              className="h-full border-2 border-amber-300 rounded-2xl shadow-xs"
            />
          </div>
        )}

        <div
          className={`${
            showMap ? 'lg:col-span-6 xl:col-span-5' : ''
          } overflow-y-auto rounded-2xl border border-slate-200 bg-white p-3.5 sm:p-4 space-y-3`}
        >
          {mode === 'st' && (
            <>
              <div className="text-xs font-bold text-[#92400E]">ST計算 (2点間の方向角・距離)</div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {renderSelect('p1', '始点 (P1)', p1Id, setP1Id)}
                {renderSelect('p2', '終点 (P2)', p2Id, setP2Id)}
              </div>
              {stResult ? (
                <div className="grid grid-cols-2 gap-2 p-3 rounded-xl bg-slate-50 border border-slate-200 font-mono tabular-nums text-xs">
                  <div>
                    <div className="text-[11px] text-slate-500">水平距離 HD</div>
                    <div className="text-base font-bold text-[#B45309]">
                      {stResult.hd.toFixed(4)} m
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">方向角</div>
                    <div className="text-base font-bold text-slate-900">
                      {formatDMS(stResult.azimuthRad)}
                    </div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">斜距離 SD</div>
                    <div className="font-bold">{stResult.sd.toFixed(4)} m</div>
                  </div>
                  <div>
                    <div className="text-[11px] text-slate-500">高低差 / 勾配</div>
                    <div className="font-bold">
                      {stResult.vd >= 0 ? '+' : ''}
                      {stResult.vd.toFixed(3)}m ({stResult.grade.toFixed(2)}%)
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-xs text-slate-500">異なる2点を選択すると方向角・距離を算出します</div>
              )}

              {/* 放射新点計算 */}
              <div className="pt-2 border-t border-slate-200 space-y-2">
                <div className="text-xs font-bold text-[#92400E]">
                  P1からの放射新点算出 (方向角・HD → 座標登録)
                </div>
                <div className="grid grid-cols-6 sm:grid-cols-5 gap-1.5 text-xs">
                  <div className="col-span-2 sm:col-span-1">
                    <label className="block text-[10px] text-slate-500">度</label>
                    <input
                      type="number"
                      value={radDeg}
                      onChange={(e) => setRadDeg(e.target.value)}
                      className="w-full h-10 px-1.5 rounded-lg border border-slate-300 font-mono tabular-nums text-center font-bold text-sm sm:text-xs"
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <label className="block text-[10px] text-slate-500">分</label>
                    <input
                      type="number"
                      value={radMin}
                      onChange={(e) => setRadMin(e.target.value)}
                      className="w-full h-10 px-1.5 rounded-lg border border-slate-300 font-mono tabular-nums text-center font-bold text-sm sm:text-xs"
                    />
                  </div>
                  <div className="col-span-2 sm:col-span-1">
                    <label className="block text-[10px] text-slate-500">秒</label>
                    <input
                      type="number"
                      value={radSec}
                      onChange={(e) => setRadSec(e.target.value)}
                      className="w-full h-10 px-1.5 rounded-lg border border-slate-300 font-mono tabular-nums text-center font-bold text-sm sm:text-xs"
                    />
                  </div>
                  <div className="col-span-3 sm:col-span-1">
                    <label className="block text-[10px] text-slate-500">HD(m)</label>
                    <input
                      type="number"
                      step="0.001"
                      value={radHd}
                      onChange={(e) => setRadHd(e.target.value)}
                      className="w-full h-10 px-2 rounded-lg border border-slate-300 font-mono tabular-nums text-right font-bold text-sm sm:text-xs"
                    />
                  </div>
                  <div className="col-span-3 sm:col-span-1">
                    <label className="block text-[10px] text-slate-500">dZ(m)</label>
                    <input
                      type="number"
                      step="0.001"
                      value={radDz}
                      onChange={(e) => setRadDz(e.target.value)}
                      className="w-full h-10 px-2 rounded-lg border border-slate-300 font-mono tabular-nums text-right font-bold text-sm sm:text-xs"
                    />
                  </div>
                </div>
                {radialResult && (
                  <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                    <div className="font-mono text-xs font-bold text-slate-900">
                      算出座標: X {radialResult.x.toFixed(4)} · Y {radialResult.y.toFixed(4)} · Z{' '}
                      {radialResult.z.toFixed(3)}
                    </div>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={saveName}
                        onChange={(e) => setSaveName(e.target.value)}
                        className="flex-1 h-10 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono font-bold"
                      />
                      <button
                        type="button"
                        onClick={() => handleSave(radialResult, '放射計算')}
                        className="min-h-[40px] px-3 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-extrabold flex items-center gap-1 whitespace-nowrap"
                      >
                        <Plus className="w-4 h-4" />
                        <span>座標登録</span>
                      </button>
                    </div>
                  </div>
                )}
              </div>
            </>
          )}

          {mode === 'four' && (
            <>
              <div className="text-xs font-bold text-slate-700">
                直線(P1–P2) と 直線(P3–P4) の交点を算出
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {renderSelect('p1', '線1 始点 (P1)', p1Id, setP1Id)}
                {renderSelect('p2', '線1 終点 (P2)', p2Id, setP2Id)}
                {renderSelect('p3', '線2 始点 (P3)', p3Id, setP3Id)}
                {renderSelect('p4', '線2 終点 (P4)', p4Id, setP4Id)}
              </div>
              {fourPtResult ? (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="font-mono tabular-nums text-xs font-bold text-slate-900">
                    交点座標: X {fourPtResult.x.toFixed(4)} · Y {fourPtResult.y.toFixed(4)} · Z{' '}
                    {fourPtResult.z.toFixed(3)}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={saveName}
                      onChange={(e) => setSaveName(e.target.value)}
                      className="flex-1 h-11 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono font-bold"
                    />
                    <button
                      type="button"
                      onClick={() => handleSave(fourPtResult, '4点交点')}
                      className="min-h-[44px] px-3.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-extrabold flex items-center gap-1 whitespace-nowrap"
                    >
                      <Plus className="w-4 h-4" />
                      <span>座標登録</span>
                    </button>
                  </div>
                </div>
              ) : (
                <div className="text-xs text-amber-600">2直線が平行のため交点がありません</div>
              )}
            </>
          )}

          {mode === 'perp' && (
            <>
              <div className="text-xs font-bold text-slate-700">
                点 P3 から 直線(P1–P2) へ下ろした垂線の足を算出
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                {renderSelect('p1', 'P1', p1Id, setP1Id)}
                {renderSelect('p2', 'P2', p2Id, setP2Id)}
                {renderSelect('p3', '対象点 P3', p3Id, setP3Id)}
              </div>
              {perpResult && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="font-mono tabular-nums text-xs text-slate-700">
                    P1からの距離: {perpResult.distFromP1.toFixed(4)}m · 離れ:{' '}
                    {perpResult.offsetRight >= 0 ? '右 ' : '左 '}
                    {Math.abs(perpResult.offsetRight).toFixed(4)}m
                  </div>
                  <div className="font-mono tabular-nums text-xs font-bold text-slate-900">
                    垂線足: X {perpResult.x.toFixed(4)} · Y {perpResult.y.toFixed(4)} · Z{' '}
                    {perpResult.z.toFixed(3)}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={saveName}
                      onChange={(e) => setSaveName(e.target.value)}
                      className="flex-1 h-11 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono font-bold"
                    />
                    <button
                      type="button"
                      onClick={() => handleSave(perpResult, '3点垂直')}
                      className="min-h-[44px] px-3.5 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-extrabold flex items-center gap-1 whitespace-nowrap"
                    >
                      <Plus className="w-4 h-4" />
                      <span>座標登録</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {mode === 'ext' && (
            <>
              <div className="text-xs font-bold text-slate-700">
                P1→P2 方向の延長距離・幅員オフセット点を算出
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {renderSelect('p1', '基点 P1', p1Id, setP1Id)}
                {renderSelect('p2', '方向点 P2', p2Id, setP2Id)}
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
                    P1からの距離 (m)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={distAlong}
                    onChange={(e) => setDistAlong(e.target.value)}
                    className="w-full h-11 px-2.5 rounded-xl border border-slate-300 bg-slate-50 font-mono tabular-nums text-sm sm:text-xs font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-500 mb-1">
                    幅員オフセット (+右/-左 m)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    value={offsetRight}
                    onChange={(e) => setOffsetRight(e.target.value)}
                    className="w-full h-11 px-2.5 rounded-xl border border-slate-300 bg-slate-50 font-mono tabular-nums text-sm sm:text-xs font-bold"
                  />
                </div>
              </div>
              {extResult && (
                <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 space-y-2">
                  <div className="font-mono text-xs font-bold text-slate-900">
                    算出座標: X {extResult.x.toFixed(4)} · Y {extResult.y.toFixed(4)} · Z{' '}
                    {extResult.z.toFixed(3)}
                  </div>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={saveName}
                      onChange={(e) => setSaveName(e.target.value)}
                      className="flex-1 h-10 px-2.5 rounded-lg border border-slate-300 bg-white text-xs font-mono font-bold"
                    />
                    <button
                      type="button"
                      onClick={() => handleSave(extResult, '延長オフセット')}
                      className="min-h-[40px] px-3 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 text-xs font-extrabold flex items-center gap-1 whitespace-nowrap"
                    >
                      <Plus className="w-4 h-4" />
                      <span>座標登録</span>
                    </button>
                  </div>
                </div>
              )}
            </>
          )}

          {mode === 'area' && (
            <>
              <div className="flex items-center justify-between text-xs">
                <span className="font-bold text-slate-700">
                  図面または一覧から点を順にタップ ({areaPoints.length}点)
                </span>
                {areaIds.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setAreaIds([])}
                    className="text-slate-500 hover:text-red-600 font-semibold"
                  >
                    クリア
                  </button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5 max-h-36 overflow-y-auto">
                {points.map((p) => {
                  const idx = areaIds.indexOf(p.id);
                  const selected = idx >= 0;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() =>
                        setAreaIds((prev) =>
                          selected ? prev.filter((id) => id !== p.id) : [...prev, p.id]
                        )
                      }
                      className={`min-h-[38px] px-3 rounded-lg text-xs font-mono font-bold border ${
                        selected
                          ? 'bg-[#FACC15] text-slate-950 border-[#CA8A04] font-extrabold'
                          : 'bg-slate-50 text-slate-700 border-slate-200'
                      }`}
                    >
                      {selected ? `${idx + 1}. ` : ''}
                      {p.name}
                    </button>
                  );
                })}
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 font-mono text-xs space-y-2">
                <div className="text-slate-500">
                  順路: {areaPoints.map((p) => p.name).join(' → ') || '3点以上を選択'}
                </div>
                <div className="flex items-baseline justify-between pt-1">
                  <span className="text-lg font-bold text-[#B45309]">
                    {areaResult.areaM2.toFixed(3)} m²
                  </span>
                  <span className="font-bold text-slate-700">
                    {areaResult.tsubo.toFixed(2)} 坪 · 周長 {areaResult.perimeter.toFixed(3)} m
                  </span>
                </div>
                {onCreateLine && areaPoints.length >= 3 && (
                  <button
                    type="button"
                    onClick={() => {
                      onCreateLine({
                        name: `求積境界 (${areaResult.areaM2.toFixed(1)}㎡)`,
                        style: 'boundary',
                        pointIds: [...areaIds, areaIds[0]],
                      });
                      setSavedNotice('求積外周を現場マップの境界線として登録しました');
                      window.setTimeout(() => setSavedNotice(null), 2400);
                    }}
                    className="w-full min-h-[38px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-sans font-extrabold text-xs flex items-center justify-center gap-1.5"
                  >
                    <GitCommitHorizontal className="w-4 h-4" />
                    <span>境界線をマップに登録</span>
                  </button>
                )}
              </div>
            </>
          )}

          {savedNotice && (
            <div className="flex items-center gap-1.5 p-2.5 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-bold text-emerald-700">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{savedNotice}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
