export const cloudSampleRate = 30;
export const cloudSampleIntervalMs = 1000 / cloudSampleRate;

export function sampleCloudTime(seconds: number) {
  return Math.floor(seconds * cloudSampleRate) / cloudSampleRate;
}
