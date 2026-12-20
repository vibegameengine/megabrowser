export type MbNrState =
  | 'unsupported_gpu'
  | 'not_installed'
  | 'weights_missing'
  | 'ready_disabled'
  | 'enabled';

export type MbTabNrMode = 'ordinary' | 'allowed' | 'working' | 'fallback';

export type MbGpuTier = 'rtx50' | 'rtx40_custom' | 'unsupported';

export type MbNrAutoStyle = 'default' | 'natural' | 'cinematic';
export type MbNrAutoQuality = 'performance' | 'balanced' | 'quality' | 'native';
export type MbNrAutoPasses = 1 | 2 | 3;

export interface MbNrAutoStatus {
  enabled: boolean;
  working: boolean;
  intensity: number;
  localTone: number;
  localStructure: number;
  skinStructure: number;
  colorStrength: number;
  paperWhite: number;
  quality?: MbNrAutoQuality;
  style: MbNrAutoStyle;
  passes?: MbNrAutoPasses;
  temporal: boolean;
  splitEnabled: boolean;
  splitPos: number;
  framesProcessed: number;
  width: number;
  height: number;
  backend: string;
  gpuMs: number;
  statusCode: number;
}

export interface MbNrAutoPatch {
  enabled?: boolean;
  intensity?: number;
  localTone?: number;
  localStructure?: number;
  skinStructure?: number;
  colorStrength?: number;
  paperWhite?: number;
  quality?: MbNrAutoQuality;
  style?: MbNrAutoStyle;
  passes?: MbNrAutoPasses;
  temporal?: boolean;
  splitEnabled?: boolean;
  splitPos?: number;
  reset?: boolean;
  origin?: string;
  remember?: boolean;
}

export interface MbGpuInfo {
  name: string;
  vendorId: number;
  deviceId: number;
  vramMb: number;
  driverVersion: string;
  tier: MbGpuTier;
  officialOneClick: boolean;
  supported: boolean;
  needsDriverUpdate: boolean;
  reason: string;
}

export interface MbNrStatus {
  state: MbNrState;
  provider: string;
  runtimeVersion: string;
  runtimeInstalled: boolean;
  runtimeStaged: boolean;
  runtimePath: string;
  runtimeBytes: number;
  systemNgxDetected: boolean;
  systemDlssNrDetected: boolean;
  systemNgxPath: string;
  systemNgxLocations: string[];
  modelValid: boolean;
  modelPath: string;
  modelSource: string;
  modelVersion: string;
  modelBytes: number;
  modelFiles: number;
  modelError: string;
  enabled: boolean;
  pinned: boolean;
  allowedOrigins: string[];
  demoUrl: string;
  autoNr?: MbNrAutoStatus;
}

export interface MbWebExtension {
  id: string;
  name: string;
  version: string;
  description: string;
  manifestVersion: number;
  sourceType: string;
  sourcePath: string;
  enabled: boolean;
  pinned: boolean;
  hasAction: boolean;
  permissions: string[];
  hostPermissions: string[];
}

export interface MbExtensionsStatus {
  gpu: MbGpuInfo;
  nr: MbNrStatus;
  webExtensions: MbWebExtension[];
}

export interface MbExtensionsActionResult {
  ok: boolean;
  code?: string;
  error?: string;
  freedBytes?: number;
  preview?: MbWebExtension;
  installed?: MbWebExtension;
  status?: MbExtensionsStatus;
}
