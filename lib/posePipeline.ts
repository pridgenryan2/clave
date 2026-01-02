export type SensorSnapshot = {
  ax: number;
  ay: number;
  az: number;
  gx: number;
  gy: number;
  gz: number;
  mx: number;
  my: number;
  mz: number;
};

export type PoseFeatures = SensorSnapshot & {
  pitch: number;
  roll: number;
  heading: number;
  motion: number;
};

export const SAMPLE_INTERVAL_MS = 50;
export const SAMPLES_PER_POSE = 32;
export const FILTER_ALPHA = 0.18;

const AXIS_STEP = 0.02;
const GYRO_STEP = 0.02;
const MAG_STEP = 0.1;
const ANGLE_STEP = 1.5;
const HEADING_STEP = 2;
const MOTION_STEP = 0.02;

export function lowPass(next: number, prev: number | null, alpha = FILTER_ALPHA) {
  if (prev === null) return next;
  return prev + alpha * (next - prev);
}

export function computePoseSnapshot(snapshot: SensorSnapshot): PoseFeatures {
  const { ax, ay, az, gx, gy, gz, mx, my } = snapshot;
  const pitch = radiansToDegrees(Math.atan2(-ax, Math.sqrt(ay * ay + az * az)));
  const roll = radiansToDegrees(Math.atan2(ay, az));
  const heading = normalizeHeading(radiansToDegrees(Math.atan2(my, mx)));
  const motion = Math.sqrt(gx * gx + gy * gy + gz * gz);

  return { ...snapshot, pitch, roll, heading, motion };
}

export function summarizeSamples(samples: SensorSnapshot[]): PoseFeatures {
  if (!samples.length) {
    return {
      ax: 0,
      ay: 0,
      az: 0,
      gx: 0,
      gy: 0,
      gz: 0,
      mx: 0,
      my: 0,
      mz: 0,
      pitch: 0,
      roll: 0,
      heading: 0,
      motion: 0,
    };
  }

  const totals = samples.reduce(
    (acc, sample) => {
      acc.ax += sample.ax;
      acc.ay += sample.ay;
      acc.az += sample.az;
      acc.gx += sample.gx;
      acc.gy += sample.gy;
      acc.gz += sample.gz;
      acc.mx += sample.mx;
      acc.my += sample.my;
      acc.mz += sample.mz;
      return acc;
    },
    {
      ax: 0,
      ay: 0,
      az: 0,
      gx: 0,
      gy: 0,
      gz: 0,
      mx: 0,
      my: 0,
      mz: 0,
    }
  );

  const count = samples.length;
  const averaged: SensorSnapshot = {
    ax: totals.ax / count,
    ay: totals.ay / count,
    az: totals.az / count,
    gx: totals.gx / count,
    gy: totals.gy / count,
    gz: totals.gz / count,
    mx: totals.mx / count,
    my: totals.my / count,
    mz: totals.mz / count,
  };

  return computePoseSnapshot(averaged);
}

export function quantizePose(pose: PoseFeatures): PoseFeatures {
  return {
    ax: quantizeValue(pose.ax, AXIS_STEP),
    ay: quantizeValue(pose.ay, AXIS_STEP),
    az: quantizeValue(pose.az, AXIS_STEP),
    gx: quantizeValue(pose.gx, GYRO_STEP),
    gy: quantizeValue(pose.gy, GYRO_STEP),
    gz: quantizeValue(pose.gz, GYRO_STEP),
    mx: quantizeValue(pose.mx, MAG_STEP),
    my: quantizeValue(pose.my, MAG_STEP),
    mz: quantizeValue(pose.mz, MAG_STEP),
    pitch: quantizeValue(pose.pitch, ANGLE_STEP),
    roll: quantizeValue(pose.roll, ANGLE_STEP),
    heading: quantizeValue(normalizeHeading(pose.heading), HEADING_STEP),
    motion: quantizeValue(pose.motion, MOTION_STEP),
  };
}

export function poseToMatrixRow(pose: PoseFeatures): number[] {
  return [
    pose.ax,
    pose.ay,
    pose.az,
    pose.gx,
    pose.gy,
    pose.gz,
    pose.mx,
    pose.my,
    pose.mz,
    pose.pitch,
    pose.roll,
    pose.heading,
  ];
}

export function quantizeValue(value: number, step: number) {
  if (!Number.isFinite(value)) return 0;
  const rounded = Math.round(value / step) * step;
  return Number(rounded.toFixed(4));
}

function radiansToDegrees(radians: number) {
  return (radians * 180) / Math.PI;
}

function normalizeHeading(heading: number) {
  const normalized = heading % 360;
  return normalized < 0 ? normalized + 360 : normalized;
}
