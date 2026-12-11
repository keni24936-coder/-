import React, {useEffect, useRef, useState} from 'react';
import {
  ArrowLeft,
  ArrowUpDown,
  BatteryCharging,
  Compass,
  Cpu,
  Home,
  MoreVertical,
  RefreshCw,
  RotateCcw,
  SquarePen,
  X,
} from 'lucide-react';
import {
  ConnectionMode,
  ConnectionState,
  EdmMode,
  PrismPreset,
  S5Telemetry,
  StationSetup,
  TrackingMode,
} from '../types/survey';
import {TrimbleS5Driver} from '../services/trimbleS5Driver';
import {
  calcPPM,
  degToRad,
  formatDMS,
  normalizeRad,
  PRISM_PRESETS,
} from '../utils/surveyMath';
import {isTiltExceeded} from './ElectronicLevelModal';
import {
  DockIconBluetooth,
  DockIconLaser,
  DockIconNonPrism,
  DockIconPrism,
  DockIconSheet,
  DockIconTracklight,
  HwIconAutoLock,
  HwIconEdmMode,
  HwIconInstrument,
  HwIconObsSettings,
  HwIconRemoteDial,
} from './SokurimoIcons';

export function formatTargetShortLabel(prism: PrismPreset): {
  kindLabel: string;
  constLabel: string;
} {
  const constLabel = `${prism.constantMm > 0 ? '+' : ''}${prism.constantMm}mm`;
  let kindLabel = 'プリズム';
  if (prism.kind === 'nonprism') kindLabel = 'ノンプリ';
  else if (prism.kind === 'sheet') kindLabel = 'シート';
  else if (prism.id === 'trimble_360') kindLabel = '360°';
  else if (prism.id === 'mt1000') kindLabel = 'MT1000';
  else if (prism.id === 'mini_30') kindLabel = '小型';
  else if (prism.id === 'zero_prism') kindLabel = '標準';
  return {kindLabel, constLabel};
}

interface TargetBadgeButtonProps {
  selectedPrism: PrismPreset;
  onClick?: () => void;
  variant?: 'light' | 'dark';
  showFullName?: boolean;
  compact?: boolean;
}

export const TargetBadgeButton: React.FC<TargetBadgeButtonProps> = ({
  selectedPrism,
  onClick,
  variant = 'light',
  showFullName = false,
  compact = false,
}) => {
  const {kindLabel, constLabel} = formatTargetShortLabel(selectedPrism);
  const IconComp =
    selectedPrism.kind === 'nonprism'
      ? DockIconNonPrism
      : selectedPrism.kind === 'sheet'
      ? DockIconSheet
      : DockIconPrism;

  const toneClass =
    variant === 'dark'
      ? selectedPrism.kind === 'nonprism'
        ? 'bg-red-950/90 hover:bg-red-900 border-red-500/70 text-red-100'
        : selectedPrism.kind === 'sheet'
        ? 'bg-amber-950/90 hover:bg-amber-900 border-amber-500/70 text-amber-100'
        : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-amber-200'
      : selectedPrism.kind === 'nonprism'
      ? 'bg-red-50 hover:bg-red-100 border-red-400 text-red-900'
      : selectedPrism.kind === 'sheet'
      ? 'bg-amber-100 hover:bg-amber-200 border-amber-500 text-slate-950'
      : 'bg-amber-50 hover:bg-amber-100 border-amber-400 text-slate-950';

  return (
    <button
      type="button"
      onClick={onClick}
      title={`${selectedPrism.name} (タップしてターゲット種別・プリズム定数を変更)`}
      className={`min-h-[32px] ${
        compact ? 'px-1.5 py-0.5 text-[10.5px]' : 'px-2 py-0.5 text-[11px]'
      } rounded-lg border font-extrabold flex items-center gap-1 whitespace-nowrap shrink-0 transition-colors active:scale-[0.98] ${toneClass}`}
    >
      <IconComp className="w-3.5 h-3.5 shrink-0" />
      {showFullName ? (
        <span>{selectedPrism.name}</span>
      ) : compact ? (
        <>
          <span className="hidden sm:inline">{kindLabel}</span>
          {selectedPrism.kind === 'nonprism' ? (
            <span className="font-mono font-extrabold tabular-nums">
              <span className="sm:hidden">DR</span>
              <span className="hidden sm:inline">{constLabel}</span>
            </span>
          ) : (
            <span className="font-mono font-extrabold tabular-nums">{constLabel}</span>
          )}
        </>
      ) : (
        <>
          <span>{kindLabel}</span>
          <span className="font-mono font-extrabold tabular-nums">{constLabel}</span>
        </>
      )}
    </button>
  );
};

interface TargetPrismModalProps {
  selectedPrism: PrismPreset;
  ht: number;
  htUnset?: boolean;
  prismPresets?: PrismPreset[];
  onSelectPrism: (preset: PrismPreset) => void;
  onApplyCustom: (
    constantMm: number,
    newHt: number,
    kind?: PrismPreset['kind'],
    htUnset?: boolean
  ) => void;
  onClose: () => void;
}

export const TargetPrismModal: React.FC<TargetPrismModalProps> = ({
  selectedPrism,
  ht,
  htUnset = false,
  prismPresets,
  onSelectPrism,
  onApplyCustom,
  onClose,
}) => {
  const effectivePresets = prismPresets && prismPresets.length > 0 ? prismPresets : PRISM_PRESETS;
  const quickConstants = Array.from(
    new Set([-30, -17.5, 0, 2, 10, 34.4, ...effectivePresets.map((p) => p.constantMm)])
  ).sort((a, b) => a - b);
  const [kind, setKind] = useState<PrismPreset['kind']>(selectedPrism.kind);
  const [constInput, setConstInput] = useState<string>(String(selectedPrism.constantMm));
  const [htInput, setHtInput] = useState<string>(ht.toFixed(3));
  const [localHtUnset, setLocalHtUnset] = useState<boolean>(htUnset);

  const parsedConst = Number.isFinite(parseFloat(constInput))
    ? parseFloat(constInput)
    : 0;
  const parsedHt = localHtUnset ? 0 : Math.max(0, parseFloat(htInput) || 0);

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-end sm:items-center justify-center p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-xl bg-white text-slate-900 border border-slate-200 shadow-2xl overflow-hidden pb-safe max-h-[90dvh] flex flex-col"
      >
        <div className="bg-[#FEF9C3] text-slate-950 border-b-2 border-[#CA8A04] px-4 py-3 flex items-center justify-between shrink-0">
          <div>
            <div className="text-sm font-extrabold text-slate-950 tracking-tight">
              ターゲット種別・プリズム定数
            </div>
            <div className="text-xs font-semibold text-slate-800">
              現在: {selectedPrism.name} / {htUnset ? 'HT 設定なし' : `HT ${ht.toFixed(3)}m`}
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="閉じる"
            className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-slate-800 hover:bg-amber-200 hover:text-slate-950 transition-colors"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3 text-xs overflow-y-auto">
          {/* Preset Picker */}
          <div>
            <div className="text-slate-900 font-extrabold mb-1.5">ターゲットプリセット</div>
            <div className="grid grid-cols-2 gap-1.5">
              {effectivePresets.map((p) => {
                const isActive =
                  selectedPrism.id === p.id && parsedConst === p.constantMm && kind === p.kind;
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => {
                      onSelectPrism(p);
                      setKind(p.kind);
                      setConstInput(String(p.constantMm));
                      setHtInput(p.defaultHt.toFixed(3));
                      setLocalHtUnset(false);
                    }}
                    className={`min-h-[44px] px-2.5 py-1.5 rounded-lg text-left font-bold border flex items-center gap-1.5 ${
                      isActive
                        ? p.kind === 'nonprism'
                          ? 'bg-red-600 border-red-700 text-white'
                          : 'bg-[#FDE047] border-2 border-[#B45309] text-slate-950'
                        : 'bg-white hover:bg-amber-50 border-slate-300 text-slate-900'
                    }`}
                  >
                    {p.kind === 'nonprism' ? (
                      <DockIconNonPrism className="w-7 h-7 shrink-0" />
                    ) : p.kind === 'sheet' ? (
                      <DockIconSheet className="w-7 h-7 shrink-0" />
                    ) : (
                      <DockIconPrism className="w-7 h-7 shrink-0" />
                    )}
                    <div className="min-w-0 leading-tight">
                      <div className="truncate text-xs font-extrabold">{p.name}</div>
                      <div
                        className={`text-[10.5px] font-mono font-bold ${
                          isActive
                            ? p.kind === 'nonprism'
                              ? 'text-white'
                              : 'text-slate-900'
                            : 'text-slate-700'
                        }`}
                      >
                        HT {p.defaultHt.toFixed(1)}m
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Target Kind Override */}
          <div>
            <div className="text-slate-600 font-bold mb-1">ターゲット種別</div>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  {id: 'prism', label: 'プリズム'},
                  {id: 'nonprism', label: 'ノンプリ(DR)'},
                  {id: 'sheet', label: '反射シート'},
                ] as const
              ).map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    setKind(item.id);
                    if (item.id === 'nonprism') {
                      setConstInput('0');
                      setHtInput('0.000');
                      setLocalHtUnset(true);
                    }
                  }}
                  className={`min-h-[36px] rounded-lg font-bold border ${
                    kind === item.id
                      ? item.id === 'nonprism'
                        ? 'bg-red-600 border-red-600 text-white'
                        : 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                      : 'bg-slate-50 border-slate-300 text-slate-700'
                  }`}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          {/* Prism Constant + HT */}
          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="block text-slate-600 font-bold mb-1">プリズム定数 (mm)</label>
              <input
                type="number"
                step="0.5"
                value={constInput}
                onChange={(e) => setConstInput(e.target.value)}
                className="w-full h-10 px-2.5 rounded-lg bg-slate-50 border border-slate-300 font-mono text-sm font-bold text-slate-900 text-right"
              />
            </div>
            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="text-slate-600 font-bold">目標高 HT (m)</label>
                <button
                  type="button"
                  onClick={() => setLocalHtUnset((u) => !u)}
                  className={`px-2 py-0.5 rounded-md border text-[10px] font-extrabold transition-colors ${
                    localHtUnset
                      ? 'bg-slate-800 border-slate-900 text-white'
                      : 'bg-slate-100 border-slate-300 text-slate-700 hover:bg-amber-50'
                  }`}
                >
                  設定なし
                </button>
              </div>
              {localHtUnset ? (
                <button
                  type="button"
                  onClick={() => setLocalHtUnset(false)}
                  className="w-full h-10 px-2.5 rounded-lg bg-slate-100 border border-slate-300 text-xs font-extrabold text-slate-700 text-center"
                >
                  設定なし (0.000m扱い · タップで入力)
                </button>
              ) : (
                <input
                  type="number"
                  step="0.01"
                  value={htInput}
                  onChange={(e) => setHtInput(e.target.value)}
                  className="w-full h-10 px-2.5 rounded-lg bg-slate-50 border border-slate-300 font-mono text-sm font-bold text-slate-900 text-right"
                />
              )}
            </div>
          </div>

          {/* Quick Constant Chips */}
          <div>
            <div className="text-[10px] text-slate-500 font-bold mb-1">
              よく使うプリズム定数 (mm)
            </div>
            <div className="flex flex-wrap gap-1">
              {quickConstants.map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setConstInput(String(val))}
                  className={`min-h-[30px] px-2 rounded-lg border font-mono text-[10.5px] font-bold ${
                    parsedConst === val
                      ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                      : 'bg-slate-50 border-slate-300 text-slate-700 hover:bg-amber-50'
                  }`}
                >
                  {val > 0 ? `+${val}` : val}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[42px] rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-bold"
            >
              キャンセル
            </button>
            <button
              type="button"
              onClick={() => {
                onApplyCustom(parsedConst, parsedHt, kind, localHtUnset);
                onClose();
              }}
              className="min-h-[42px] rounded-xl bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold"
            >
              適用して閉じる
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

interface FieldPocketTopBarProps {
  title: string;
  leftIcon?: 'home' | 'back';
  onLeftClick: () => void;
  station?: StationSetup;
  onStationClick?: () => void;
  rightBadge?: React.ReactNode;
  onMenuClick?: () => void;
  subHeader?: {
    label: string;
    value: string;
    onEdit?: () => void;
    extraRight?: React.ReactNode;
  };
}

export const FieldPocketTopBar: React.FC<FieldPocketTopBarProps> = ({
  title,
  leftIcon = 'back',
  onLeftClick,
  station,
  onStationClick,
  rightBadge,
  onMenuClick,
  subHeader,
}) => {
  return (
    <header className="bg-white text-slate-950 border-b-[3px] border-[#EAB308] shrink-0 select-none">
      <div className="min-h-[48px] px-1.5 sm:px-2.5 py-1 flex items-center justify-between gap-1.5">
        <div className="flex items-center gap-1 min-w-0 flex-1">
          <button
            type="button"
            onClick={onLeftClick}
            aria-label={leftIcon === 'home' ? 'ホームへ戻る' : '戻る'}
            title={`${title} · ホームへ戻る`}
            className="min-w-[34px] min-h-[36px] rounded-lg flex items-center justify-center text-slate-800 hover:bg-amber-100 hover:text-slate-950 active:bg-amber-200 shrink-0 transition-colors"
          >
            {leftIcon === 'home' ? <Home className="w-[18px] h-[18px]" /> : <ArrowLeft className="w-[18px] h-[18px]" />}
          </button>

          {station ? (
            <button
              type="button"
              onClick={onStationClick}
              title="タップして器械設置（器械点・後視点）を開く"
              className="flex flex-col justify-center min-w-0 flex-1 text-left hover:opacity-85 active:opacity-75 leading-tight py-0.5"
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="px-1 py-0.5 rounded bg-amber-100 border border-amber-300 text-[9.5px] sm:text-[10px] font-extrabold text-slate-900 shrink-0 leading-none">
                  器械点
                </span>
                <span className="text-[15px] sm:text-[17px] font-mono font-black tracking-tight text-slate-950 truncate leading-tight">
                  {station.stationName || '未設定'}
                </span>
                {!station.isOriented && (
                  <span className="px-1 py-0.5 rounded text-[9px] sm:text-[9.5px] font-extrabold shrink-0 leading-none bg-amber-100 text-amber-900 border border-amber-300">
                    未設置
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 min-w-0 mt-0.5">
                <span className="px-1 py-0.5 rounded bg-slate-100 border border-slate-300 text-[9.5px] sm:text-[10px] font-extrabold text-slate-700 shrink-0 leading-none">
                  後視点
                </span>
                <span className="text-[15px] sm:text-[17px] font-mono font-black tracking-tight text-slate-900 truncate leading-tight">
                  {station.method === 'resection'
                    ? station.backsightName || '後方交会'
                    : station.backsightName || '未設定'}
                </span>
              </div>
            </button>
          ) : (
            <h1 className="text-sm sm:text-base font-extrabold tracking-tight text-slate-950 text-center truncate flex-1 min-w-0">
              {title}
            </h1>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {rightBadge}
          {onMenuClick && (
            <button
              type="button"
              onClick={onMenuClick}
              aria-label="条件・メニュー"
              className="min-w-[34px] min-h-[34px] rounded-lg flex items-center justify-center text-slate-800 hover:bg-amber-100 hover:text-slate-950 transition-colors"
            >
              <MoreVertical className="w-5 h-5" />
            </button>
          )}
        </div>
      </div>

      {subHeader && (
        <div className="px-3 py-1 bg-[#FEF9C3] border-t border-amber-300 flex items-center justify-between gap-2 text-xs">
          <div className="flex items-center gap-1.5 min-w-0 font-bold">
            <span className="text-slate-800 shrink-0">{subHeader.label}</span>
            <span className="font-mono font-extrabold text-slate-950 truncate">{subHeader.value}</span>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            {subHeader.extraRight}
            {subHeader.onEdit && (
              <button
                type="button"
                onClick={subHeader.onEdit}
                aria-label={`${subHeader.label}を編集`}
                className="min-w-[32px] min-h-[30px] rounded border border-amber-500 bg-white hover:bg-amber-100 flex items-center justify-center text-slate-900"
              >
                <SquarePen className="w-4 h-4" />
              </button>
            )}
          </div>
        </div>
      )}
    </header>
  );
};

interface FieldPocketHardwareBarProps {
  telemetry: S5Telemetry;
  connectionMode: ConnectionMode;
  connectionState: ConnectionState;
  connectionError: string | null;
  selectedPrism: PrismPreset;
  ht: number;
  htUnset?: boolean;
  prismPresets?: PrismPreset[];
  htPresets?: number[];
  onConnectSimulator: () => void;
  onConnectWebBle: () => void;
  onSetEdmMode: (mode: EdmMode) => void;
  onSetTrackingMode: (mode: TrackingMode) => void;
  onSelectPrism: (preset: PrismPreset) => void;
  onUpdateCustomPrismConst: (constantMm: number, newHt: number, nextKind?: PrismPreset['kind'], htUnset?: boolean) => void;
  onToggleLaserPointer: () => void;
  onToggleTracklight: () => void;
  onSearchPrism: () => void;
  onChangeFace: () => void;
  onJogServo: (dHaDeg: number, dVaDeg: number) => void;
  onStartJog?: (haDegPerSec: number, vaDegPerSec: number) => void;
  onStopServo?: () => void;
  onTurnToAngles: (haRad: number, vaRad: number) => Promise<void> | void;
  backsightZeroOffsetRad?: number;
  stationOriented?: boolean;
  tiltToleranceSec?: number;
  tempC?: number;
  pressureHpa?: number;
  onSetAtmosphere?: (tempC: number, pressureHpa: number) => void;
  onUiClick?: () => void;
}

function normalizeDeg(deg: number): number {
  return ((deg % 360) + 360) % 360;
}

function wrapSignedDeg(deg: number): number {
  return ((((deg + 180) % 360) + 360) % 360) - 180;
}

function extractCompassHeading(
  e: DeviceOrientationEvent
): {heading: number; absolute: boolean} | null {
  const wk = (e as DeviceOrientationEvent & {webkitCompassHeading?: number})
    .webkitCompassHeading;
  if (typeof wk === 'number' && Number.isFinite(wk)) {
    return {heading: normalizeDeg(wk), absolute: true};
  }
  if (e.alpha === null || !Number.isFinite(e.alpha)) return null;
  const alpha = degToRad(e.alpha);
  const betaDeg = e.beta ?? 0;
  const beta = degToRad(betaDeg);
  const gamma = degToRad(e.gamma ?? 0);
  let east: number;
  let north: number;
  if (Math.abs(betaDeg) > 60) {
    east =
      -Math.cos(alpha) * Math.sin(gamma) -
      Math.sin(alpha) * Math.sin(beta) * Math.cos(gamma);
    north =
      -Math.sin(alpha) * Math.sin(gamma) +
      Math.cos(alpha) * Math.sin(beta) * Math.cos(gamma);
  } else {
    east = -Math.sin(alpha) * Math.cos(beta);
    north = Math.cos(alpha) * Math.cos(beta);
  }
  if (Math.hypot(east, north) < 1e-4) return null;
  return {
    heading: normalizeDeg((Math.atan2(east, north) * 180) / Math.PI),
    absolute: Boolean(e.absolute),
  };
}

export const FieldPocketHardwareBar: React.FC<FieldPocketHardwareBarProps> = ({
  telemetry,
  connectionMode,
  connectionState,
  connectionError,
  selectedPrism,
  ht,
  htUnset = false,
  prismPresets,
  onConnectSimulator,
  onConnectWebBle,
  onSetEdmMode,
  onSetTrackingMode,
  onSelectPrism,
  onUpdateCustomPrismConst,
  onToggleLaserPointer,
  onToggleTracklight,
  onSearchPrism,
  onChangeFace,
  onJogServo,
  onStartJog,
  onStopServo,
  onTurnToAngles,
  backsightZeroOffsetRad = 0,
  stationOriented = false,
  tiltToleranceSec = 30,
  tempC,
  pressureHpa,
  onSetAtmosphere,
  onUiClick,
}) => {
  const effectivePrismPresets =
    prismPresets && prismPresets.length > 0 ? prismPresets : PRISM_PRESETS;
  const [modal, setModal] = useState<'remote' | 'obs_cfg' | 'connect' | 'edm' | null>(null);
  const [htInput, setHtInput] = useState(ht.toFixed(3));
  const [localHtUnset, setLocalHtUnset] = useState<boolean>(htUnset);
  const [constInput, setConstInput] = useState(String(selectedPrism.constantMm));
  const [tempInput, setTempInput] = useState(String((tempC ?? telemetry.tempC).toFixed(1)));
  const [pressInput, setPressInput] = useState(String((pressureHpa ?? telemetry.pressureHpa).toFixed(1)));
  const [slewDeg, setSlewDeg] = useState('0');
  const [invertVa, setInvertVa] = useState<boolean>(() => {
    try {
      return localStorage.getItem('s5_slew_invert_va_v1') === '1';
    } catch {
      return false;
    }
  });
  const [speedTier, setSpeedTier] = useState<'normal' | 'fast' | 'max'>(() => {
    try {
      const saved = localStorage.getItem('s5_slew_speed_tier_v1');
      return saved === 'normal' || saved === 'fast' || saved === 'max' ? saved : 'fast';
    } catch {
      return 'fast';
    }
  });
  const [activeJogStage, setActiveJogStage] = useState<'fast' | 'mid' | 'slow' | null>(null);
  const [activeWedgeKey, setActiveWedgeKey] = useState<string | null>(null);
  const holdRef = useRef<{startedAt: number} | null>(null);
  const tapReleaseTimerRef = useRef<number | null>(null);

  // Smartphone electronic compass slew (コンパス旋回)
  const [compassOpen, setCompassOpen] = useState(false);
  const [compassHeadingDeg, setCompassHeadingDeg] = useState<number | null>(null);
  const [compassAbsolute, setCompassAbsolute] = useState(false);
  const [compassPermState, setCompassPermState] = useState<
    'ready' | 'prompt' | 'granted' | 'denied'
  >('ready');
  const [compassAimMode, setCompassAimMode] = useState<'toward_ts' | 'same_dir'>('toward_ts');
  const [compassOffsetDeg, setCompassOffsetDeg] = useState<number>(() => {
    try {
      const raw = localStorage.getItem('s5_compass_offset_deg_v1');
      const val = raw ? parseFloat(raw) : 0;
      return Number.isFinite(val) ? val : 0;
    } catch {
      return 0;
    }
  });
  const [compassKeepVa, setCompassKeepVa] = useState(true);
  const [compassSearchAfter, setCompassSearchAfter] = useState(false);
  const [compassTestDeg, setCompassTestDeg] = useState(0);
  const [compassStatusMsg, setCompassStatusMsg] = useState<string | null>(null);
  const [compassSlewing, setCompassSlewing] = useState(false);
  const hasAbsoluteEventRef = useRef(false);
  const smoothedCompassVecRef = useRef<{e: number; n: number} | null>(null);

  const isConnected = connectionState === 'connected';
  const isRealConnected = isConnected && connectionMode !== 'simulator';
  const isAutoLock = telemetry.trackingMode !== 'MANUAL';
  const isLocked = telemetry.prismLocked && isAutoLock;

  useEffect(() => {
    if (modal !== 'remote' || !compassOpen) {
      hasAbsoluteEventRef.current = false;
      smoothedCompassVecRef.current = null;
      return;
    }
    const reqPermFn = (
      DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      }
    )?.requestPermission;
    if (typeof reqPermFn === 'function' && compassPermState !== 'granted') {
      setCompassPermState('prompt');
      return;
    }

    const handleOrientation = (e: DeviceOrientationEvent, isAbsoluteChannel: boolean) => {
      if (isAbsoluteChannel) {
        hasAbsoluteEventRef.current = true;
      } else if (hasAbsoluteEventRef.current && !e.absolute) {
        return;
      }
      const parsed = extractCompassHeading(e);
      if (!parsed) return;
      const rad = degToRad(parsed.heading);
      const rawE = Math.sin(rad);
      const rawN = Math.cos(rad);
      const prev = smoothedCompassVecRef.current;
      const alpha = 0.35;
      const nextE = prev ? prev.e * (1 - alpha) + rawE * alpha : rawE;
      const nextN = prev ? prev.n * (1 - alpha) + rawN * alpha : rawN;
      smoothedCompassVecRef.current = {e: nextE, n: nextN};
      const smoothedDeg = normalizeDeg((Math.atan2(nextE, nextN) * 180) / Math.PI);
      setCompassHeadingDeg(smoothedDeg);
      setCompassAbsolute(parsed.absolute || isAbsoluteChannel);
    };

    const onAbs = (e: Event) => handleOrientation(e as DeviceOrientationEvent, true);
    const onRel = (e: Event) => handleOrientation(e as DeviceOrientationEvent, false);
    window.addEventListener('deviceorientationabsolute', onAbs);
    window.addEventListener('deviceorientation', onRel);
    return () => {
      window.removeEventListener('deviceorientationabsolute', onAbs);
      window.removeEventListener('deviceorientation', onRel);
    };
  }, [modal, compassOpen, compassPermState]);

  const handleRequestCompassPermission = async () => {
    onUiClick?.();
    const reqPermFn = (
      DeviceOrientationEvent as unknown as {
        requestPermission?: () => Promise<'granted' | 'denied'>;
      }
    )?.requestPermission;
    if (typeof reqPermFn !== 'function') {
      setCompassPermState('granted');
      return;
    }
    try {
      const res = await reqPermFn();
      setCompassPermState(res === 'granted' ? 'granted' : 'denied');
      if (res !== 'granted') {
        setCompassStatusMsg('コンパスセンサーの使用が拒否されました');
      }
    } catch {
      setCompassPermState('denied');
      setCompassStatusMsg('コンパスセンサー許可に失敗しました');
    }
  };

  const saveCompassOffset = (nextDeg: number) => {
    const wrapped = Number(wrapSignedDeg(nextDeg).toFixed(2));
    setCompassOffsetDeg(wrapped);
    try {
      localStorage.setItem('s5_compass_offset_deg_v1', String(wrapped));
    } catch {
      // ignore
    }
  };

  const effectivePhoneHeadingDeg = compassHeadingDeg ?? compassTestDeg;
  const rawTargetAzDeg = normalizeDeg(
    effectivePhoneHeadingDeg + (compassAimMode === 'toward_ts' ? 180 : 0)
  );
  const targetWorldAzDeg = normalizeDeg(rawTargetAzDeg + compassOffsetDeg);
  const targetCompassHaRad = normalizeRad(
    degToRad(targetWorldAzDeg) - backsightZeroOffsetRad
  );
  const f1CurrentHaRad =
    telemetry.face === 1 ? telemetry.haRad : normalizeRad(telemetry.haRad - Math.PI);
  const f1CurrentVaRad =
    telemetry.face === 1 ? telemetry.vaRad : normalizeRad(Math.PI * 2 - telemetry.vaRad);
  const currentWorldAzDeg = normalizeDeg(
    (normalizeRad(f1CurrentHaRad + backsightZeroOffsetRad) * 180) / Math.PI
  );
  const targetCompassVaRad = compassKeepVa ? f1CurrentVaRad : degToRad(90);

  const handleCalibrateCompassOffset = () => {
    onUiClick?.();
    const nextOff = wrapSignedDeg(currentWorldAzDeg - rawTargetAzDeg);
    saveCompassOffset(nextOff);
    setCompassStatusMsg(
      `現在のTS向き (${currentWorldAzDeg.toFixed(1)}°) で基準補正しました`
    );
    window.setTimeout(() => setCompassStatusMsg(null), 2600);
  };

  const handleExecuteCompassSlew = async () => {
    onUiClick?.();
    setCompassSlewing(true);
    try {
      await onTurnToAngles(targetCompassHaRad, targetCompassVaRad);
      if (compassSearchAfter && telemetry.edmMode !== 'DR') {
        if (!isAutoLock) {
          onSetTrackingMode('AUTOLOCK');
        }
        onSearchPrism();
        setCompassStatusMsg('スマホ方向へ旋回後、プリズムをサーチします');
      } else {
        setCompassStatusMsg(
          `スマホ方向 (HA ${formatDMS(targetCompassHaRad)}) へ旋回しました`
        );
      }
    } finally {
      setCompassSlewing(false);
      window.setTimeout(() => setCompassStatusMsg(null), 2800);
    }
  };

  const dialRates =
    speedTier === 'max'
      ? {fastHa: 90, fastVa: 75, midHa: 25, midVa: 22, slowHa: 3.0, slowVa: 3.0}
      : speedTier === 'fast'
      ? {fastHa: 55, fastVa: 48, midHa: 16, midVa: 14, slowHa: 2.0, slowVa: 2.0}
      : {fastHa: 30, fastVa: 28, midHa: 10, midVa: 10, slowHa: 1.2, slowVa: 1.2};

  const selectSpeedTier = (tier: 'normal' | 'fast' | 'max') => {
    onUiClick?.();
    setSpeedTier(tier);
    try {
      localStorage.setItem('s5_slew_speed_tier_v1', tier);
    } catch {
      // ignore
    }
  };

  const toggleInvertVa = () => {
    setInvertVa((prev) => {
      const next = !prev;
      try {
        localStorage.setItem('s5_slew_invert_va_v1', next ? '1' : '0');
      } catch {
        // ignore
      }
      return next;
    });
  };

  const annularWedgePath = (
    cx: number,
    cy: number,
    rIn: number,
    rOut: number,
    startDeg: number,
    endDeg: number
  ) => {
    const s = (startDeg * Math.PI) / 180;
    const e = (endDeg * Math.PI) / 180;
    const largeArc = endDeg - startDeg > 180 ? 1 : 0;
    const x1 = cx + rOut * Math.cos(s);
    const y1 = cy + rOut * Math.sin(s);
    const x2 = cx + rOut * Math.cos(e);
    const y2 = cy + rOut * Math.sin(e);
    const x3 = cx + rIn * Math.cos(e);
    const y3 = cy + rIn * Math.sin(e);
    const x4 = cx + rIn * Math.cos(s);
    const y4 = cy + rIn * Math.sin(s);
    return `M ${x1.toFixed(2)} ${y1.toFixed(2)} A ${rOut} ${rOut} 0 ${largeArc} 1 ${x2.toFixed(2)} ${y2.toFixed(2)} L ${x3.toFixed(2)} ${y3.toFixed(2)} A ${rIn} ${rIn} 0 ${largeArc} 0 ${x4.toFixed(2)} ${y4.toFixed(2)} Z`;
  };

  const startWedgeHold = (
    wedgeKey: string,
    stage: 'fast' | 'mid' | 'slow',
    haRate: number,
    vaRate: number,
    fallbackStepHa: number,
    fallbackStepVa: number
  ) => {
    onUiClick?.();
    setActiveJogStage(stage);
    setActiveWedgeKey(wedgeKey);
    const effVaRate = invertVa ? -vaRate : vaRate;
    const effFallbackVa = invertVa ? -fallbackStepVa : fallbackStepVa;
    if (onStartJog) {
      if (tapReleaseTimerRef.current !== null) {
        window.clearTimeout(tapReleaseTimerRef.current);
        tapReleaseTimerRef.current = null;
      }
      holdRef.current = {startedAt: Date.now()};
      onStartJog(haRate, effVaRate);
    } else {
      onJogServo(fallbackStepHa, effFallbackVa);
    }
  };

  const endWedgeHold = () => {
    setActiveJogStage(null);
    setActiveWedgeKey(null);
    if (!holdRef.current) return;
    const elapsed = Date.now() - holdRef.current.startedAt;
    holdRef.current = null;
    if (!onStopServo) return;
    if (elapsed < 170) {
      tapReleaseTimerRef.current = window.setTimeout(() => {
        tapReleaseTimerRef.current = null;
        onStopServo();
      }, 170 - elapsed);
    } else {
      onStopServo();
    }
  };

  useEffect(() => {
    if (!activeWedgeKey) return;
    const handleGlobalUp = () => {
      endWedgeHold();
    };
    window.addEventListener('pointerup', handleGlobalUp);
    window.addEventListener('pointercancel', handleGlobalUp);
    return () => {
      window.removeEventListener('pointerup', handleGlobalUp);
      window.removeEventListener('pointercancel', handleGlobalUp);
    };
  });

  const openModal = (m: 'remote' | 'obs_cfg' | 'connect' | 'edm' | null) => {
    onUiClick?.();
    if (m === 'obs_cfg') {
      setHtInput(ht.toFixed(3));
      setLocalHtUnset(htUnset);
      setConstInput(String(selectedPrism.constantMm));
      setTempInput((tempC ?? telemetry.tempC).toFixed(1));
      setPressInput((pressureHpa ?? telemetry.pressureHpa).toFixed(1));
    }
    setModal(m);
  };

  return (
    <>
      {/* Trimble Yellow Instrument 6-Icon Hardware Bottom Bar */}
      <div
        aria-label="TS機器コントロールバー"
        className="bg-white text-slate-950 border-t-[3px] border-[#EAB308] px-1.5 py-1 grid grid-cols-6 gap-1 items-center shrink-0 select-none pb-safe"
      >
        {/* 1. 観測設定 */}
        <button
          type="button"
          onClick={() => openModal('obs_cfg')}
          className="min-h-[52px] rounded-lg flex flex-col items-center justify-center gap-0.5 hover:bg-amber-100/70 active:bg-amber-200/70 transition-colors"
        >
          <HwIconObsSettings className="w-6 h-6" />
          <span className="text-[11px] font-extrabold text-slate-950 leading-none whitespace-nowrap">
            観測設定
          </span>
        </button>

        {/* 2. 接続 */}
        <button
          type="button"
          onClick={() => openModal('connect')}
          className="min-h-[52px] rounded-lg flex flex-col items-center justify-center gap-0.5 hover:bg-amber-100/70 active:bg-amber-200/70 transition-colors"
        >
          <div className="relative">
            <HwIconInstrument className="w-6 h-6" />
            <span
              className={`absolute -right-1.5 -bottom-0.5 w-3.5 h-3.5 rounded text-[9px] font-black flex items-center justify-center border border-white ${
                isRealConnected
                  ? 'bg-emerald-600 text-white'
                  : connectionMode === 'simulator' && isConnected
                  ? 'bg-amber-400 text-slate-950'
                  : 'bg-red-600 text-white'
              }`}
            >
              {isRealConnected ? '○' : connectionMode === 'simulator' && isConnected ? 'D' : '×'}
            </span>
          </div>
          <span className="text-[11px] font-extrabold text-slate-950 leading-none whitespace-nowrap">
            {isRealConnected ? '実機接続' : connectionMode === 'simulator' && isConnected ? 'DEMO' : '未接続'}
          </span>
        </button>

        {/* 3. 自動追尾 */}
        <button
          type="button"
          onClick={() => {
            onUiClick?.();
            if (!isAutoLock) {
              onSetTrackingMode('AUTOLOCK');
              onSearchPrism();
            } else {
              onSearchPrism();
            }
          }}
          className="min-h-[52px] rounded-lg flex flex-col items-center justify-center gap-0.5 hover:bg-amber-100/70 active:bg-amber-200/70 transition-colors"
        >
          <div className="relative">
            <HwIconAutoLock className={`w-6 h-6 ${isAutoLock ? '' : 'opacity-65'}`} />
            <span
              className={`absolute -right-1.5 -bottom-0.5 w-3.5 h-3.5 rounded text-[9px] font-black flex items-center justify-center border border-white ${
                isLocked ? 'bg-emerald-600 text-white' : 'bg-red-600 text-white'
              }`}
            >
              {isLocked ? '○' : '×'}
            </span>
          </div>
          <span className="text-[11px] font-extrabold text-slate-950 leading-none whitespace-nowrap">
            {isAutoLock ? '自動追尾' : '手動視準'}
          </span>
        </button>

        {/* 4. リモコン */}
        <button
          type="button"
          onClick={() => openModal('remote')}
          className="min-h-[52px] rounded-lg flex flex-col items-center justify-center gap-0.5 hover:bg-amber-100/70 active:bg-amber-200/70 transition-colors"
        >
          <HwIconRemoteDial className="w-6 h-6" />
          <span className="text-[11px] font-extrabold text-slate-950 leading-none whitespace-nowrap">
            リモコン
          </span>
        </button>

        {/* 5. 測距モード */}
        <button
          type="button"
          onClick={() => openModal(modal === 'edm' ? null : 'edm')}
          aria-label="測距モード切替"
          aria-expanded={modal === 'edm'}
          className={`min-h-[52px] rounded-lg flex flex-col items-center justify-center gap-0.5 transition-colors ${
            modal === 'edm'
              ? 'bg-amber-200/90'
              : telemetry.edmMode === 'DR'
              ? 'bg-red-50/70 hover:bg-red-100/70'
              : 'hover:bg-amber-100/70 active:bg-amber-200/70'
          }`}
        >
          <div className="relative">
            <HwIconEdmMode className="w-6 h-6" isNonPrism={telemetry.edmMode === 'DR'} />
            <span
              className={`absolute -right-2 -bottom-0.5 px-1 rounded text-[8.5px] font-mono font-black leading-tight border border-white ${
                telemetry.edmMode === 'DR'
                  ? 'bg-red-600 text-white'
                  : telemetry.edmMode === 'TRK'
                  ? 'bg-sky-600 text-white'
                  : telemetry.edmMode === 'FSTD'
                  ? 'bg-amber-500 text-slate-950'
                  : 'bg-emerald-600 text-white'
              }`}
            >
              {telemetry.edmMode}
            </span>
          </div>
          <span className="text-[11px] font-extrabold text-slate-950 leading-none whitespace-nowrap">
            測距モード
          </span>
        </button>

        {/* 6. Battery % */}
        <div className="min-h-[50px] flex flex-col items-center justify-center gap-1 text-slate-950">
          <BatteryCharging
            className={`w-5 h-5 ${
              telemetry.batteryPct <= 20
                ? 'text-red-700'
                : telemetry.batteryPct <= 40
                ? 'text-amber-700'
                : 'text-emerald-700'
            }`}
          />
          <span
            className={`text-[11px] font-mono font-extrabold leading-none tabular-nums ${
              telemetry.batteryPct <= 20 ? 'text-red-700' : 'text-slate-950'
            }`}
          >
            {telemetry.batteryPct}%
          </span>
        </div>
      </div>

      {/* Modal 1: Trimble Yellow Servo Remote Control (リモコン) */}
      {modal === 'remote' && (
        <div
          className="fixed inset-0 z-50 bg-[#F6F5F0] text-slate-950 flex flex-col justify-between"
          role="dialog"
          aria-label="リモコン"
        >
          {/* Remote Header */}
          <div className="bg-white text-slate-950 border-b-[3px] border-[#EAB308] px-3 py-2.5 flex items-center justify-between">
            <button
              type="button"
              onClick={() => {
                endWedgeHold();
                setCompassOpen(false);
                setModal(null);
              }}
              className="min-h-[36px] px-3 rounded-lg bg-slate-100 hover:bg-slate-200 border border-slate-300 text-xs font-extrabold text-slate-950"
            >
              閉じる
            </button>
            <span className="text-sm sm:text-base font-extrabold text-slate-950 tracking-tight">
              {compassOpen ? 'コンパス旋回' : 'サーボリモコン'}
            </span>
            <button
              type="button"
              onClick={() => {
                onUiClick?.();
                onChangeFace();
              }}
              className="min-h-[36px] px-2.5 rounded-lg bg-[#FEF08A] hover:bg-[#FDE047] border border-[#B45309] text-xs font-mono font-extrabold text-slate-950 flex items-center gap-1"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>F{telemetry.face}</span>
            </button>
          </div>

          {/* Center Machined Encoder D-Pad / Compass Slew View */}
          <div className="flex-1 flex flex-col items-center justify-center px-4 py-2.5 gap-2.5 overflow-y-auto">
            {/* Live BT / S5 verification status readout */}
            <div className="flex flex-wrap items-center justify-center gap-1.5 text-[11px] font-bold">
              {!TrimbleS5Driver.isAndroidNative() && connectionMode === 'simulator' ? (
                <button
                  type="button"
                  onClick={() => setModal('connect')}
                  className="px-2.5 py-1 rounded-md bg-amber-50 text-amber-900 border border-amber-300 hover:bg-amber-100"
                >
                  DEMOモード中 (タップしてBluetooth接続へ)
                </button>
              ) : isRealConnected ? (
                <span
                  className={`px-2.5 py-1 rounded-md border ${
                    telemetry.s5Verified
                      ? 'bg-emerald-50 text-emerald-900 border-emerald-300'
                      : 'bg-amber-50 text-amber-900 border-amber-300'
                  }`}
                >
                  {telemetry.s5Verified
                    ? `実機接続: ${telemetry.instrumentModel || 'Trimble S5'}`
                    : 'Bluetooth接続済 · S5応答待機中'}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => setModal('connect')}
                  className="px-2.5 py-1 rounded-md bg-red-50 text-red-800 border border-red-300"
                >
                  未接続 (タップして接続)
                </button>
              )}
              {isTiltExceeded(telemetry, tiltToleranceSec, connectionMode) && (
                <span className="px-2.5 py-1 rounded-md bg-red-50 text-red-800 border border-red-300">
                  要整準 (チルト範囲超過)
                </span>
              )}
              {!compassOpen && (
                <button
                  type="button"
                  onClick={toggleInvertVa}
                  className={`min-h-[28px] px-2 py-0.5 rounded-md border text-[10px] font-bold flex items-center gap-1 whitespace-nowrap ${
                    invertVa
                      ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                      : 'bg-white border-amber-200 text-slate-700 hover:bg-amber-50'
                  }`}
                >
                  <ArrowUpDown className="w-3 h-3" />
                  <span>上下反転 {invertVa ? 'ON' : 'OFF'}</span>
                </button>
              )}
            </div>

            {/* Quick Remote Actions: Auto-Track ON/OFF + Compass Slew */}
            <div className="w-full max-w-xs grid grid-cols-2 gap-2 shrink-0">
              <button
                type="button"
                onClick={() => {
                  onUiClick?.();
                  onSetTrackingMode(isAutoLock ? 'MANUAL' : 'AUTOLOCK');
                }}
                className={`min-h-[44px] px-2.5 rounded-xl border-2 font-extrabold text-xs flex items-center justify-center gap-1.5 transition-colors shadow-2xs ${
                  isAutoLock
                    ? 'bg-[#FEF9C3] border-[#CA8A04] text-slate-950'
                    : 'bg-white hover:bg-slate-50 border-slate-300 text-slate-700'
                }`}
              >
                <div className="relative shrink-0">
                  <HwIconAutoLock className={`w-5 h-5 ${isAutoLock ? '' : 'opacity-60'}`} />
                  <span
                    className={`absolute -right-1 -bottom-0.5 w-2.5 h-2.5 rounded-full border border-white ${
                      isLocked
                        ? 'bg-emerald-500'
                        : isAutoLock
                        ? 'bg-amber-500'
                        : 'bg-slate-400'
                    }`}
                  />
                </div>
                <span className="whitespace-nowrap">
                  自動追尾 {isAutoLock ? 'ON' : 'OFF'}
                </span>
              </button>

              <button
                type="button"
                onClick={() => {
                  onUiClick?.();
                  setCompassOpen((v) => !v);
                }}
                className={`min-h-[44px] px-2.5 rounded-xl border-2 font-extrabold text-xs flex items-center justify-center gap-1.5 transition-colors shadow-2xs ${
                  compassOpen
                    ? 'bg-sky-600 border-sky-700 text-white'
                    : 'bg-white hover:bg-sky-50 border-sky-300 text-sky-950'
                }`}
              >
                <Compass className={`w-5 h-5 shrink-0 ${compassOpen ? 'text-white' : 'text-sky-700'}`} />
                <span className="whitespace-nowrap">
                  {compassOpen ? 'ダイヤルに戻る' : 'コンパス旋回'}
                </span>
              </button>
            </div>

            {compassOpen ? (
              <div className="w-full max-w-xs rounded-2xl bg-white border-2 border-[#EAB308] p-3 space-y-2.5 shadow-sm text-xs">
                {compassPermState === 'prompt' && (
                  <button
                    type="button"
                    onClick={handleRequestCompassPermission}
                    className="w-full min-h-[44px] rounded-xl bg-sky-600 hover:bg-sky-700 text-white font-extrabold text-xs flex items-center justify-center gap-1.5"
                  >
                    <Compass className="w-4 h-4" />
                    <span>スマホのコンパスセンサーを許可する</span>
                  </button>
                )}

                {/* Visual Compass Dial */}
                <div className="flex items-center gap-3">
                  <div className="relative w-[132px] h-[132px] shrink-0">
                    <svg viewBox="0 0 140 140" className="w-full h-full">
                      <circle cx="70" cy="70" r="64" fill="#FFFBEB" stroke="#CA8A04" strokeWidth="2.5" />
                      <circle cx="70" cy="70" r="48" fill="#FFFFFF" stroke="#E2E8F0" strokeWidth="1.2" />
                      {/* Cardinal marks */}
                      <text x="70" y="17" textAnchor="middle" fontSize="11" fontWeight="900" fill="#DC2626">
                        N
                      </text>
                      <text x="125" y="74" textAnchor="middle" fontSize="10" fontWeight="800" fill="#475569">
                        E
                      </text>
                      <text x="70" y="131" textAnchor="middle" fontSize="10" fontWeight="800" fill="#475569">
                        S
                      </text>
                      <text x="15" y="74" textAnchor="middle" fontSize="10" fontWeight="800" fill="#475569">
                        W
                      </text>

                      {/* Current TS Direction (amber dashed line + prism icon) */}
                      <g transform={`rotate(${currentWorldAzDeg} 70 70)`}>
                        <line
                          x1="70"
                          y1="70"
                          x2="70"
                          y2="24"
                          stroke="#D97706"
                          strokeWidth="2.5"
                          strokeDasharray="4 2.5"
                          strokeLinecap="round"
                        />
                        <circle cx="70" cy="24" r="4" fill="#FACC15" stroke="#92400E" strokeWidth="1.5" />
                      </g>

                      {/* Target TS Slew Azimuth (solid red/orange arrow) */}
                      <g transform={`rotate(${targetWorldAzDeg} 70 70)`}>
                        <line
                          x1="70"
                          y1="70"
                          x2="70"
                          y2="22"
                          stroke="#DC2626"
                          strokeWidth="3"
                          strokeLinecap="round"
                        />
                        <polygon points="70,14 75.5,25 64.5,25" fill="#DC2626" />
                      </g>

                      {/* Phone Heading Arrow (sky-blue needle) */}
                      <g transform={`rotate(${effectivePhoneHeadingDeg} 70 70)`}>
                        <line
                          x1="70"
                          y1="70"
                          x2="70"
                          y2="34"
                          stroke="#0284C7"
                          strokeWidth="3"
                          strokeLinecap="round"
                        />
                        <polygon points="70,27 74.5,36 65.5,36" fill="#0284C7" />
                      </g>
                      <circle cx="70" cy="70" r="5" fill="#0F172A" stroke="#FFFFFF" strokeWidth="1.5" />
                    </svg>
                  </div>

                  <div className="flex-1 min-w-0 space-y-1.5 font-mono tabular-nums text-[11px]">
                    <div className="flex items-center justify-between border-b border-amber-100 pb-1">
                      <span className="font-sans font-bold text-sky-800">スマホ方位</span>
                      <span className="text-sm font-extrabold text-sky-900">
                        {effectivePhoneHeadingDeg.toFixed(1)}°
                      </span>
                    </div>
                    <div className="flex items-center justify-between border-b border-amber-100 pb-1">
                      <span className="font-sans font-bold text-red-700">旋回目標HA</span>
                      <span className="text-sm font-extrabold text-red-700">
                        {((targetCompassHaRad * 180) / Math.PI).toFixed(1)}°
                      </span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="font-sans font-bold text-amber-800">現在TS方位</span>
                      <span className="font-extrabold text-slate-800">
                        {currentWorldAzDeg.toFixed(1)}°
                      </span>
                    </div>
                    <div className="text-[10px] font-sans font-bold text-slate-500 flex flex-wrap gap-x-2">
                      <span className="text-sky-700">■スマホ</span>
                      <span className="text-red-600">▲旋回先</span>
                      <span className="text-amber-700">●現在TS</span>
                    </div>
                  </div>
                </div>

                {/* Aiming Mode: Point Phone at TS vs Same Direction */}
                <div className="space-y-1">
                  <div className="text-[10.5px] font-bold text-slate-600">スマホの向け方</div>
                  <div className="grid grid-cols-2 gap-1.5">
                    <button
                      type="button"
                      onClick={() => {
                        onUiClick?.();
                        setCompassAimMode('toward_ts');
                      }}
                      className={`min-h-[38px] px-2 rounded-lg border text-[11px] font-extrabold ${
                        compassAimMode === 'toward_ts'
                          ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                          : 'bg-slate-50 border-slate-300 text-slate-700'
                      }`}
                    >
                      TSに向けて (+180°)
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onUiClick?.();
                        setCompassAimMode('same_dir');
                      }}
                      className={`min-h-[38px] px-2 rounded-lg border text-[11px] font-extrabold ${
                        compassAimMode === 'same_dir'
                          ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                          : 'bg-slate-50 border-slate-300 text-slate-700'
                      }`}
                    >
                      同じ向き (0°)
                    </button>
                  </div>
                </div>

                {/* Calibration Row */}
                <div className="rounded-xl bg-amber-50/70 border border-amber-200 p-2 space-y-1.5">
                  <div className="flex items-center justify-between text-[10.5px]">
                    <span className="font-bold text-slate-700">
                      方位補正 ({stationOriented ? '座標北基準' : '任意基準'})
                    </span>
                    <span className="font-mono font-extrabold text-[#92400E]">
                      {compassOffsetDeg >= 0
                        ? `+${compassOffsetDeg.toFixed(1)}°`
                        : `${compassOffsetDeg.toFixed(1)}°`}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={handleCalibrateCompassOffset}
                      className="flex-1 min-h-[34px] px-2 rounded-lg bg-white hover:bg-amber-100 border border-amber-300 text-[11px] font-extrabold text-slate-900"
                    >
                      現在TS向きで基準補正
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        onUiClick?.();
                        saveCompassOffset(0);
                      }}
                      aria-label="方位補正を0にリセット"
                      className="min-h-[34px] px-2.5 rounded-lg bg-white hover:bg-slate-100 border border-slate-300 text-[11px] font-bold text-slate-700 flex items-center gap-1"
                    >
                      <RotateCcw className="w-3 h-3" />
                      <span>0°</span>
                    </button>
                  </div>
                </div>

                {/* VA & Search Options */}
                <div className="flex items-center justify-between gap-2 text-[11px]">
                  <label className="flex items-center gap-1.5 font-bold text-slate-700 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={compassKeepVa}
                      onChange={(e) => setCompassKeepVa(e.target.checked)}
                      className="w-4 h-4 accent-[#CA8A04]"
                    />
                    <span>現在鉛直角を維持</span>
                  </label>
                  {telemetry.edmMode !== 'DR' && (
                    <label className="flex items-center gap-1.5 font-bold text-slate-700 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={compassSearchAfter}
                        onChange={(e) => setCompassSearchAfter(e.target.checked)}
                        className="w-4 h-4 accent-[#CA8A04]"
                      />
                      <span>旋回後サーチ</span>
                    </label>
                  )}
                </div>

                {/* Manual fallback slider shown only when no live hardware compass event has arrived */}
                {compassHeadingDeg === null ? (
                  <div className="rounded-xl bg-slate-50 border border-slate-200 p-2 space-y-1">
                    <div className="flex items-center justify-between text-[10.5px] font-bold text-slate-600">
                      <span>コンパス待機中 (テスト方位入力可)</span>
                      <span className="font-mono text-slate-900">{compassTestDeg}°</span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={359}
                      value={compassTestDeg}
                      onChange={(e) => setCompassTestDeg(Number(e.target.value))}
                      className="w-full accent-[#CA8A04]"
                    />
                  </div>
                ) : (
                  <div className="text-[10.5px] font-bold text-emerald-700 text-center">
                    電子コンパス受信中 ({compassAbsolute ? '真北/磁北絶対角' : '相対角'})
                  </div>
                )}

                {compassStatusMsg && (
                  <div className="px-2.5 py-1.5 rounded-lg bg-emerald-50 border border-emerald-300 text-[11px] font-bold text-emerald-900 text-center">
                    {compassStatusMsg}
                  </div>
                )}

                <button
                  type="button"
                  disabled={compassSlewing || telemetry.isSlewing}
                  onClick={handleExecuteCompassSlew}
                  className="w-full min-h-[48px] rounded-xl bg-[#FACC15] hover:bg-[#EAB308] active:bg-[#CA8A04] disabled:opacity-55 border-2 border-[#CA8A04] text-slate-950 font-extrabold text-sm flex items-center justify-center gap-2 shadow-sm"
                >
                  <Compass className="w-5 h-5" />
                  <span>
                    {compassSlewing || telemetry.isSlewing
                      ? '旋回中...'
                      : compassSearchAfter && telemetry.edmMode !== 'DR'
                      ? 'スマホ方向へ旋回＋サーチ'
                      : 'TSをスマホ方向へ旋回'}
                  </span>
                </button>
              </div>
            ) : (
            <>
            <div className="relative w-[276px] h-[276px] sm:w-[300px] sm:h-[300px] select-none shrink-0 touch-none">
              <svg
                viewBox="0 0 260 260"
                className="w-full h-full drop-shadow-md touch-none"
                onPointerUp={endWedgeHold}
                onPointerCancel={endWedgeHold}
                onPointerLeave={endWedgeHold}
              >
                <defs>
                  <linearGradient id="dialOuterGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#FDE047" />
                    <stop offset="100%" stopColor="#FACC15" />
                  </linearGradient>
                  <linearGradient id="dialMidGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#FEF9C3" />
                    <stop offset="100%" stopColor="#FEF08A" />
                  </linearGradient>
                  <linearGradient id="dialInnerGrad" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0%" stopColor="#FFFFFF" />
                    <stop offset="100%" stopColor="#FFFBEB" />
                  </linearGradient>
                </defs>

                {/* Bright Trimble Yellow Outer Bezel with Compass Tick Marks */}
                <circle cx="130" cy="130" r="127" fill="#FFFFFF" stroke="#CA8A04" strokeWidth="2.5" />
                {Array.from({length: 24}).map((_, idx) => {
                  const ang = (idx * 15 * Math.PI) / 180;
                  const r1 = idx % 6 === 0 ? 119.5 : 121.5;
                  const r2 = 125;
                  return (
                    <line
                      key={idx}
                      x1={130 + Math.cos(ang) * r1}
                      y1={130 + Math.sin(ang) * r1}
                      x2={130 + Math.cos(ang) * r2}
                      y2={130 + Math.sin(ang) * r2}
                      stroke={idx % 6 === 0 ? '#78350F' : '#94A3B8'}
                      strokeWidth={idx % 6 === 0 ? '2' : '1.1'}
                    />
                  );
                })}

                {/* 3-Stage Concentric Annular Wedges: Outer(高速 92..119), Middle(中速 65..92), Inner(微動 38..65) */}
                {(
                  [
                    {
                      dir: 'up',
                      startDeg: 225,
                      endDeg: 315,
                      fast: {ha: 0, va: -dialRates.fastVa, sHa: 0, sVa: -10},
                      mid: {ha: 0, va: -dialRates.midVa, sHa: 0, sVa: -2},
                      slow: {ha: 0, va: -dialRates.slowVa, sHa: 0, sVa: -0.2},
                    },
                    {
                      dir: 'right',
                      startDeg: -45,
                      endDeg: 45,
                      fast: {ha: dialRates.fastHa, va: 0, sHa: 15, sVa: 0},
                      mid: {ha: dialRates.midHa, va: 0, sHa: 3, sVa: 0},
                      slow: {ha: dialRates.slowHa, va: 0, sHa: 0.2, sVa: 0},
                    },
                    {
                      dir: 'down',
                      startDeg: 45,
                      endDeg: 135,
                      fast: {ha: 0, va: dialRates.fastVa, sHa: 0, sVa: 10},
                      mid: {ha: 0, va: dialRates.midVa, sHa: 0, sVa: 2},
                      slow: {ha: 0, va: dialRates.slowVa, sHa: 0, sVa: 0.2},
                    },
                    {
                      dir: 'left',
                      startDeg: 135,
                      endDeg: 225,
                      fast: {ha: -dialRates.fastHa, va: 0, sHa: -15, sVa: 0},
                      mid: {ha: -dialRates.midHa, va: 0, sHa: -3, sVa: 0},
                      slow: {ha: -dialRates.slowHa, va: 0, sHa: -0.2, sVa: 0},
                    },
                  ] as const
                ).map((sector) => {
                  const fastKey = `${sector.dir}-fast`;
                  const midKey = `${sector.dir}-mid`;
                  const slowKey = `${sector.dir}-slow`;
                  return (
                    <g key={sector.dir}>
                      {/* Stage 3: Outer Ring (高速) */}
                      <path
                        d={annularWedgePath(130, 130, 92, 119, sector.startDeg, sector.endDeg)}
                        fill={activeWedgeKey === fastKey ? '#F59E0B' : 'url(#dialOuterGrad)'}
                        stroke="#92400E"
                        strokeWidth="2"
                        className="cursor-pointer hover:opacity-90"
                        onPointerDown={(e) => {
                          e.preventDefault();
                          startWedgeHold(
                            fastKey,
                            'fast',
                            sector.fast.ha,
                            sector.fast.va,
                            sector.fast.sHa,
                            sector.fast.sVa
                          );
                        }}
                      />
                      {/* Stage 2: Middle Ring (中速) */}
                      <path
                        d={annularWedgePath(130, 130, 65, 92, sector.startDeg, sector.endDeg)}
                        fill={activeWedgeKey === midKey ? '#FDE047' : 'url(#dialMidGrad)'}
                        stroke="#B45309"
                        strokeWidth="1.8"
                        className="cursor-pointer hover:opacity-90"
                        onPointerDown={(e) => {
                          e.preventDefault();
                          startWedgeHold(
                            midKey,
                            'mid',
                            sector.mid.ha,
                            sector.mid.va,
                            sector.mid.sHa,
                            sector.mid.sVa
                          );
                        }}
                      />
                      {/* Stage 1: Inner Ring (微動) */}
                      <path
                        d={annularWedgePath(130, 130, 38, 65, sector.startDeg, sector.endDeg)}
                        fill={activeWedgeKey === slowKey ? '#FEF08A' : 'url(#dialInnerGrad)'}
                        stroke="#CA8A04"
                        strokeWidth="1.8"
                        className="cursor-pointer hover:opacity-90"
                        onPointerDown={(e) => {
                          e.preventDefault();
                          startWedgeHold(
                            slowKey,
                            'slow',
                            sector.slow.ha,
                            sector.slow.va,
                            sector.slow.sHa,
                            sector.slow.sVa
                          );
                        }}
                      />
                    </g>
                  );
                })}

                {/* High-Contrast 3-Stage Chevrons: Outer(3) · Middle(2) · Inner(1) */}
                <g
                  fill="none"
                  stroke="#0F172A"
                  strokeWidth="2.4"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="pointer-events-none"
                >
                  {/* Up: Outer 3, Middle 2, Inner 1 */}
                  <polyline points="122,21 130,16 138,21" />
                  <polyline points="122,28 130,23 138,28" />
                  <polyline points="122,35 130,30 138,35" />
                  <polyline points="123,51 130,45 137,51" />
                  <polyline points="123,59 130,53 137,59" />
                  <polyline points="124,81 130,75 136,81" />

                  {/* Down: Outer 3, Middle 2, Inner 1 */}
                  <polyline points="122,239 130,244 138,239" />
                  <polyline points="122,232 130,237 138,232" />
                  <polyline points="122,225 130,230 138,225" />
                  <polyline points="123,209 130,215 137,209" />
                  <polyline points="123,201 130,207 137,201" />
                  <polyline points="124,179 130,185 136,179" />

                  {/* Left: Outer 3, Middle 2, Inner 1 */}
                  <polyline points="21,122 16,130 21,138" />
                  <polyline points="28,122 23,130 28,138" />
                  <polyline points="35,122 30,130 35,138" />
                  <polyline points="51,123 45,130 51,137" />
                  <polyline points="59,123 53,130 59,137" />
                  <polyline points="81,124 75,130 81,136" />

                  {/* Right: Outer 3, Middle 2, Inner 1 */}
                  <polyline points="239,122 244,130 239,138" />
                  <polyline points="232,122 237,130 232,138" />
                  <polyline points="225,122 230,130 225,138" />
                  <polyline points="209,123 215,130 209,137" />
                  <polyline points="201,123 207,130 201,137" />
                  <polyline points="179,124 185,130 179,136" />
                </g>

                {/* Center Circle: サーチ */}
                <circle
                  cx="130"
                  cy="130"
                  r="36"
                  fill={telemetry.isSearching ? '#FEF08A' : '#FFFFFF'}
                  stroke="#B45309"
                  strokeWidth="2.8"
                  className="cursor-pointer hover:fill-[#FFFBEB] active:fill-[#FEF08A]"
                  onClick={() => {
                    onUiClick?.();
                    onSearchPrism();
                  }}
                />
                <circle
                  cx="130"
                  cy="130"
                  r="30"
                  fill="none"
                  stroke="#CA8A04"
                  strokeOpacity="0.45"
                  strokeWidth="1.2"
                  className="pointer-events-none"
                />
                <text
                  x="130"
                  y="135"
                  textAnchor="middle"
                  fontSize="14.5"
                  fontWeight="900"
                  fill="#0F172A"
                  className="pointer-events-none"
                >
                  {telemetry.isSearching ? '探索中' : 'サーチ'}
                </text>
              </svg>
            </div>

            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {(
                [
                  {id: 'normal', label: '標準 30°/s'},
                  {id: 'fast', label: '高速 55°/s'},
                  {id: 'max', label: '最速 90°/s'},
                ] as const
              ).map((tier) => (
                <button
                  key={tier.id}
                  type="button"
                  onClick={() => selectSpeedTier(tier.id)}
                  className={`min-h-[30px] px-2.5 rounded-md border text-[11px] font-extrabold ${
                    speedTier === tier.id
                      ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                      : 'bg-white border-slate-300 text-slate-700 hover:bg-amber-50'
                  }`}
                >
                  {tier.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-center gap-1.5">
              {([-45, -10, 10, 45] as const).map((deg) => (
                <button
                  key={deg}
                  type="button"
                  onClick={() => {
                    onUiClick?.();
                    onJogServo(deg, 0);
                  }}
                  className="min-h-[32px] px-2.5 rounded-md bg-slate-800 hover:bg-slate-700 active:bg-[#CA8A04] text-white font-mono text-[11px] font-bold"
                >
                  {deg > 0 ? `+${deg}°` : `${deg}°`}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-center gap-2">
              {activeJogStage ? (
                <span className="px-2.5 py-1 rounded-md bg-[#FACC15] border border-[#B45309] text-xs font-extrabold text-slate-950">
                  {activeJogStage === 'fast'
                    ? `高速旋回中 (${dialRates.fastHa}°/s)`
                    : activeJogStage === 'mid'
                    ? `中速旋回中 (${dialRates.midHa}°/s)`
                    : `微動旋回中 (${dialRates.slowHa}°/s)`}
                </span>
              ) : (
                <span className="text-[11px] font-bold text-slate-900 text-center">
                  3段階旋回: 外=高速(&gt;&gt;&gt;) · 中=中速(&gt;&gt;) · 内=微動(&gt;)
                </span>
              )}
              {onStopServo && (
                <button
                  type="button"
                  onClick={() => {
                    onUiClick?.();
                    endWedgeHold();
                    onStopServo();
                  }}
                  className="px-2.5 py-1 rounded-md bg-red-600 hover:bg-red-700 text-white text-[11px] font-bold shrink-0"
                >
                  旋回停止 (0x5B)
                </button>
              )}
            </div>

            {telemetry.lastWarning && (
              <div className="w-full max-w-xs px-3 py-1.5 rounded-lg bg-red-50 border border-red-300 text-[11px] font-bold text-red-800 text-center">
                {telemetry.lastWarning}
              </div>
            )}

            {/* Tabular Angle + Status Box */}
            <div className="w-full max-w-xs rounded-xl border border-slate-300 bg-white overflow-hidden font-mono tabular-nums shadow-xs">
              <div className="px-3 py-2 flex items-center justify-between border-b border-slate-200">
                <span className="font-sans text-xs font-bold text-slate-600">水平角</span>
                <span className="text-lg font-extrabold text-slate-900">
                  {formatDMS(normalizeRad(telemetry.haRad))}
                </span>
              </div>
              <div className="px-3 py-2 flex items-center justify-between border-b border-slate-200">
                <span className="font-sans text-xs font-bold text-slate-600">鉛直角</span>
                <span className="text-lg font-extrabold text-slate-900">
                  {formatDMS(normalizeRad(telemetry.vaRad))}
                </span>
              </div>
              <div className="px-3 py-2 bg-slate-50 text-center text-sm font-sans font-bold">
                {telemetry.isSearching ? (
                  <span className="text-[#B45309]">プリズム探索中...</span>
                ) : telemetry.prismLocked ? (
                  <span className="text-emerald-700">サーチ完了（自動追尾ロック中）</span>
                ) : (
                  <span className="text-amber-700">
                    {telemetry.trackingMode === 'MANUAL' ? '手動視準モード' : 'プリズム未ロック'}
                  </span>
                )}
              </div>
            </div>
            </>
            )}
          </div>

          {/* Bottom 3-Button Remote Bar */}
          <div className="bg-white border-t-[3px] border-[#EAB308] px-3 py-2 grid grid-cols-3 gap-2 pb-safe">
            <button
              type="button"
              onClick={() => setModal('obs_cfg')}
              className="min-h-[54px] rounded-xl bg-white hover:bg-amber-50 border border-slate-300 text-slate-950 flex flex-col items-center justify-center gap-1"
            >
              <HwIconObsSettings className="w-6 h-6" />
              <span className="text-xs font-extrabold text-slate-950">設定</span>
            </button>
            <button
              type="button"
              onClick={() => {
                onUiClick?.();
                onToggleTracklight();
              }}
              className={`min-h-[54px] rounded-xl flex flex-col items-center justify-center gap-1 border ${
                telemetry.tracklight
                  ? 'bg-emerald-100 border-emerald-600 text-emerald-950'
                  : 'bg-white hover:bg-amber-50 border-slate-300 text-slate-950'
              }`}
            >
              <DockIconTracklight className="w-6 h-6" />
              <span className="text-xs font-extrabold">
                ガイドライト {telemetry.tracklight ? 'ON' : 'OFF'}
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                onUiClick?.();
                onToggleLaserPointer();
              }}
              className={`min-h-[54px] rounded-xl flex flex-col items-center justify-center gap-1 border ${
                telemetry.laserPointer
                  ? 'bg-red-100 border-red-600 text-red-950'
                  : 'bg-white hover:bg-amber-50 border-slate-300 text-slate-950'
              }`}
            >
              <DockIconLaser className="w-6 h-6" />
              <span className="text-xs font-extrabold">
                レーザー {telemetry.laserPointer ? 'ON' : 'OFF'}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Modal 2: 観測設定 (EDM / 追尾方式 / プリズム定数 / 旋回) */}
      {modal === 'obs_cfg' && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-xl bg-white text-slate-950 border border-slate-300 shadow-2xl overflow-hidden pb-safe max-h-[90dvh] flex flex-col"
          >
            <div className="bg-[#FEF9C3] text-slate-950 border-b-2 border-[#CA8A04] px-4 py-3 flex items-center justify-between">
              <span className="text-sm font-extrabold text-slate-950 tracking-tight">観測設定 (TS条件)</span>
              <button
                type="button"
                onClick={() => setModal(null)}
                aria-label="閉じる"
                className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-slate-800 hover:bg-amber-200 hover:text-slate-950 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-3 text-xs overflow-y-auto">
              <div>
                <div className="text-slate-900 font-extrabold mb-1.5">測距モード (EDM)</div>
                <div className="grid grid-cols-4 gap-1.5">
                  {(['STD', 'FSTD', 'TRK', 'DR'] as EdmMode[]).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onSetEdmMode(m)}
                      className={`min-h-[40px] rounded-lg font-bold border ${
                        telemetry.edmMode === m
                          ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                          : 'bg-slate-100 border-slate-300 text-slate-700'
                      }`}
                    >
                      {m === 'DR' ? 'ノンプリ' : m}
                    </button>
                  ))}
                </div>
              </div>

              <div>
                <div className="text-slate-600 font-bold mb-1.5">視準・追尾方式</div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() => onSetTrackingMode('AUTOLOCK')}
                    className={`min-h-[40px] rounded-lg font-bold border ${
                      isAutoLock
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                        : 'bg-slate-100 border-slate-300 text-slate-700'
                    }`}
                  >
                    自動追尾 (AUTOLOCK)
                  </button>
                  <button
                    type="button"
                    onClick={() => onSetTrackingMode('MANUAL')}
                    className={`min-h-[40px] rounded-lg font-bold border ${
                      !isAutoLock
                        ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                        : 'bg-slate-100 border-slate-300 text-slate-700'
                    }`}
                  >
                    手動視準 (MANUAL)
                  </button>
                </div>
              </div>

              <div>
                <div className="text-slate-600 font-bold mb-1.5">ターゲット種別・プリズム定数</div>
                <div className="grid grid-cols-2 gap-1.5">
                  {effectivePrismPresets.map((p) => (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => {
                        onSelectPrism(p);
                        setConstInput(String(p.constantMm));
                        setHtInput(p.defaultHt.toFixed(3));
                        setLocalHtUnset(false);
                      }}
                      className={`min-h-[42px] px-2 rounded-lg text-left font-bold border flex items-center gap-1.5 ${
                        selectedPrism.id === p.id
                          ? 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                          : 'bg-slate-50 border-slate-300 text-slate-800 hover:bg-amber-50'
                      }`}
                    >
                      {p.kind === 'nonprism' ? (
                        <DockIconNonPrism className="w-6 h-6 shrink-0" />
                      ) : p.kind === 'sheet' ? (
                        <DockIconSheet className="w-6 h-6 shrink-0" />
                      ) : (
                        <DockIconPrism className="w-6 h-6 shrink-0" />
                      )}
                      <span className="truncate">{p.name}</span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-slate-600 font-bold mb-1">プリズム定数 (mm)</label>
                  <input
                    type="number"
                    step="0.5"
                    value={constInput}
                    onChange={(e) => setConstInput(e.target.value)}
                    className="w-full h-10 px-2 rounded-lg bg-slate-50 border border-slate-300 font-mono text-slate-900 font-bold text-right"
                  />
                </div>
                <div>
                  <div className="flex items-center justify-between mb-1">
                    <label className="text-slate-600 font-bold">目標高 HT (m)</label>
                    <button
                      type="button"
                      onClick={() => setLocalHtUnset((u) => !u)}
                      className={`px-1.5 py-0.5 rounded border text-[10px] font-extrabold ${
                        localHtUnset
                          ? 'bg-slate-800 border-slate-900 text-white'
                          : 'bg-slate-100 border-slate-300 text-slate-700'
                      }`}
                    >
                      設定なし
                    </button>
                  </div>
                  {localHtUnset ? (
                    <button
                      type="button"
                      onClick={() => setLocalHtUnset(false)}
                      className="w-full h-10 px-2 rounded-lg bg-slate-100 border border-slate-300 text-[11px] font-extrabold text-slate-700 text-center"
                    >
                      設定なし (0.000m扱い)
                    </button>
                  ) : (
                    <input
                      type="number"
                      step="0.01"
                      value={htInput}
                      onChange={(e) => setHtInput(e.target.value)}
                      className="w-full h-10 px-2 rounded-lg bg-slate-50 border border-slate-300 font-mono text-slate-900 font-bold text-right"
                    />
                  )}
                </div>
              </div>

              <div className="bg-amber-50/70 border border-amber-200 rounded-lg p-2.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-slate-800 font-extrabold">気象・大気補正 (PPM)</span>
                  <span className="font-mono font-extrabold text-[#92400E]">
                    PPM:{' '}
                    {(() => {
                      const p = calcPPM(
                        Number.isFinite(parseFloat(tempInput)) ? parseFloat(tempInput) : 20,
                        Number.isFinite(parseFloat(pressInput)) ? parseFloat(pressInput) : 1013.2
                      );
                      return p >= 0 ? `+${p.toFixed(1)}` : p.toFixed(1);
                    })()}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="block text-slate-600 font-bold mb-1">気温 (°C)</label>
                    <input
                      type="number"
                      step="0.5"
                      value={tempInput}
                      onChange={(e) => setTempInput(e.target.value)}
                      className="w-full h-9 px-2 rounded-lg bg-white border border-slate-300 font-mono text-slate-900 font-bold text-right"
                    />
                  </div>
                  <div>
                    <label className="block text-slate-600 font-bold mb-1">気圧 (hPa)</label>
                    <input
                      type="number"
                      step="0.5"
                      value={pressInput}
                      onChange={(e) => setPressInput(e.target.value)}
                      className="w-full h-9 px-2 rounded-lg bg-white border border-slate-300 font-mono text-slate-900 font-bold text-right"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="block text-slate-600 font-bold mb-1">水平角指定旋回 (°)</label>
                <div className="flex gap-1">
                  <input
                    type="number"
                    step="0.1"
                    value={slewDeg}
                    onChange={(e) => setSlewDeg(e.target.value)}
                    className="w-full h-10 px-2 rounded-lg bg-slate-50 border border-slate-300 font-mono text-slate-900"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      onTurnToAngles(degToRad(parseFloat(slewDeg) || 0), degToRad(90));
                    }}
                    className="px-3 rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-bold whitespace-nowrap"
                  >
                    旋回
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => {
                  onUpdateCustomPrismConst(
                    parseFloat(constInput) || 0,
                    localHtUnset ? 0 : Math.max(0, parseFloat(htInput) || 0),
                    undefined,
                    localHtUnset
                  );
                  const nextT = parseFloat(tempInput);
                  const nextP = parseFloat(pressInput);
                  if (onSetAtmosphere && Number.isFinite(nextT) && Number.isFinite(nextP)) {
                    onSetAtmosphere(nextT, nextP);
                  }
                  setModal(null);
                }}
                className="w-full min-h-[44px] rounded-lg bg-[#FACC15] hover:bg-[#EAB308] border border-[#CA8A04] text-slate-950 font-extrabold"
              >
                OK
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal 3: 接続 (DEMO / Bluetooth) */}
      {modal === 'connect' && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/45 flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full sm:max-w-sm rounded-t-2xl sm:rounded-xl bg-white text-slate-900 border border-slate-200 shadow-2xl overflow-hidden pb-safe"
          >
            <div className="bg-gradient-to-r from-[#FEF9C3] via-[#FFFDF2] to-white text-slate-900 border-b-2 border-[#EAB308] px-4 py-3 flex items-center justify-between">
              <span className="text-sm font-extrabold text-slate-900 tracking-tight">TS接続 (Trimble S5)</span>
              <button
                type="button"
                onClick={() => setModal(null)}
                aria-label="閉じる"
                className="min-w-[36px] min-h-[36px] rounded-lg flex items-center justify-center text-slate-600 hover:bg-amber-100 hover:text-slate-900 transition-colors"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 space-y-2.5 text-xs">
              {!TrimbleS5Driver.isAndroidNative() && (
                <button
                  type="button"
                  onClick={() => {
                    onConnectSimulator();
                    setModal(null);
                  }}
                  className={`w-full min-h-[52px] px-3 rounded-lg border text-left flex items-center gap-3 ${
                    connectionMode === 'simulator'
                      ? 'bg-amber-50 border-amber-400 text-amber-900 font-bold'
                      : 'bg-slate-50 border-slate-300 text-slate-800'
                  }`}
                >
                  <Cpu className="w-5 h-5 text-amber-600 shrink-0" />
                  <div>
                    <div className="font-bold">DEMO・練習専用シミュレータ</div>
                    <div className="text-[11px] text-slate-500">仮想Trimble S5で全機能を練習</div>
                  </div>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  onConnectWebBle();
                  setModal(null);
                }}
                className={`w-full min-h-[52px] px-3 rounded-lg border text-left flex items-center gap-3 ${
                  (connectionMode === 'web_ble' ||
                    connectionMode === 'android_bt' ||
                    connectionMode === 'android_ftconnect') &&
                  isConnected
                    ? 'bg-emerald-50 border-emerald-400 text-emerald-900 font-bold'
                    : 'bg-slate-50 border-slate-300 text-slate-800'
                }`}
              >
                <DockIconBluetooth className="w-6 h-6 shrink-0" />
                <div>
                  <div className="font-bold">
                    {connectionMode === 'android_ftconnect'
                      ? 'Bluetooth (FTConnect 連携中)'
                      : TrimbleS5Driver.isAndroidNative()
                      ? 'Bluetooth 接続 (SPP / BLE / FTConnect)'
                      : 'Bluetooth / BLE ブリッジ'}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    {TrimbleS5Driver.isAndroidNative()
                      ? TrimbleS5Driver.isFtConnectAvailable()
                        ? 'FTConnectサービス経由または直接SPP/BLEを選択'
                        : 'ペアリング済 / スキャンからS5を選択'
                      : TrimbleS5Driver.isWebBluetoothSupported()
                      ? '無線シリアルアダプタ接続'
                      : 'Bluetooth非対応ブラウザ'}
                  </div>
                </div>
              </button>

              {connectionError && (
                <div className="p-2.5 rounded-lg bg-red-50 border border-red-300 text-red-700 text-[11px]">
                  {connectionError}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal 4: 測距モード (EDM) クイック切替 */}
      {modal === 'edm' && (
        <div
          className="fixed inset-0 z-50 bg-slate-900/35 flex items-end justify-center p-2 pb-[68px]"
          onClick={() => setModal(null)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-label="測距モード切替"
            className="w-full max-w-md rounded-2xl bg-white text-slate-950 border-2 border-[#EAB308] shadow-2xl overflow-hidden"
          >
            <div className="bg-[#FEF9C3] border-b border-amber-300 px-3.5 py-2 flex items-center justify-between">
              <span className="text-xs font-extrabold text-slate-950">
                測距モード (EDM) 切替
              </span>
              <span className="text-[11px] font-mono font-extrabold text-[#92400E]">
                現在: {telemetry.edmMode === 'DR' ? 'ノンプリ (DR)' : telemetry.edmMode}
              </span>
            </div>
            <div className="p-2.5 grid grid-cols-4 gap-1.5 text-xs">
              {(
                [
                  {id: 'STD', label: '精密', sub: 'STD'},
                  {id: 'FSTD', label: '高速', sub: 'FSTD'},
                  {id: 'TRK', label: '連続追尾', sub: 'TRK'},
                  {id: 'DR', label: 'ノンプリ', sub: 'DR'},
                ] as Array<{id: EdmMode; label: string; sub: string}>
              ).map((item) => {
                const active = telemetry.edmMode === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onUiClick?.();
                      onSetEdmMode(item.id);
                      setModal(null);
                    }}
                    className={`min-h-[54px] px-1.5 py-1.5 rounded-xl border-2 flex flex-col items-center justify-center gap-0.5 transition-colors ${
                      active
                        ? item.id === 'DR'
                          ? 'bg-red-600 border-red-700 text-white'
                          : 'bg-[#FACC15] border-[#CA8A04] text-slate-950'
                        : 'bg-slate-50 hover:bg-amber-50 border-slate-200 text-slate-800'
                    }`}
                  >
                    <span className="text-xs font-extrabold whitespace-nowrap leading-tight">
                      {item.label}
                    </span>
                    <span
                      className={`text-[10px] font-mono font-bold leading-none ${
                        active
                          ? item.id === 'DR'
                            ? 'text-red-100'
                            : 'text-slate-800'
                          : 'text-slate-500'
                      }`}
                    >
                      {item.sub}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
