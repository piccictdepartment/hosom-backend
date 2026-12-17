export const COMPLETION_PERCENT = 98;
export const MAX_PLAYBACK_RATE = 1.05;
export const MIN_STEP_SECONDS = 3;
export const MAX_STEP_SECONDS = 20;

export type PlayerState = "UNSTARTED" | "ENDED" | "PLAYING" | "PAUSED" | "BUFFERING" | "CUED";
export type WatchedRange = [number, number];

export interface WatchState {
  durationSeconds: number | null;
  lastPositionSeconds: number;
  furthestWatchedSeconds: number;
  watchedSeconds: number;
  percentWatched: number;
  watchedRanges: WatchedRange[];
  lastHeartbeatAt: Date | null;
  completedAt: Date | null;
}

export interface HeartbeatInput {
  currentTime: number;
  duration: number | null;
  state: PlayerState;
  playbackRate: number;
}

export interface HeartbeatResult {
  state: WatchState;
  jumpRejected: boolean;
  rateRejected: boolean;
  completedNow: boolean;
}

export function parseWatchedRanges(value: unknown): WatchedRange[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    if (!Array.isArray(item) || item.length < 2) return [];
    const start = Number(item[0]);
    const end = Number(item[1]);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return [];
    return [[Math.max(0, start), Math.max(0, end)] as WatchedRange];
  });
}

export function mergeRanges(ranges: WatchedRange[], start: number, end: number): WatchedRange[] {
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return ranges;
  const next = [...ranges, [Math.max(0, start), Math.max(0, end)] as WatchedRange].sort((a, b) => a[0] - b[0]);
  const merged: WatchedRange[] = [];
  for (const range of next) {
    const last = merged[merged.length - 1];
    if (!last || range[0] > last[1] + 0.35) merged.push([range[0], range[1]]);
    else last[1] = Math.max(last[1], range[1]);
  }
  return merged;
}

export function rangeSeconds(ranges: WatchedRange[]): number {
  return ranges.reduce((sum, [start, end]) => sum + Math.max(0, end - start), 0);
}

function allowedStep(lastHeartbeatAt: Date | null, now: Date) {
  const elapsed = lastHeartbeatAt ? Math.max(0, (now.getTime() - lastHeartbeatAt.getTime()) / 1000) : 8;
  return Math.min(MAX_STEP_SECONDS, Math.max(MIN_STEP_SECONDS, elapsed + 2));
}

function withTotals(state: WatchState): WatchState {
  const watchedSeconds = Math.round(rangeSeconds(state.watchedRanges));
  const percentWatched = state.durationSeconds
    ? Math.min(100, Math.round((watchedSeconds / state.durationSeconds) * 100))
    : 0;
  return { ...state, watchedSeconds, percentWatched };
}

export function isWatchComplete(state: WatchState, playerState: PlayerState) {
  if (!state.durationSeconds || state.durationSeconds <= 0) return false;
  if (state.percentWatched < COMPLETION_PERCENT) return false;
  if (state.furthestWatchedSeconds < state.durationSeconds * (COMPLETION_PERCENT / 100)) return false;
  return (
    playerState === "ENDED" ||
    state.lastPositionSeconds >= state.durationSeconds - 2 ||
    state.furthestWatchedSeconds >= state.durationSeconds - 2
  );
}

export function allowedWatchPosition(state: Pick<WatchState, "completedAt" | "durationSeconds" | "furthestWatchedSeconds">) {
  if (state.completedAt && state.durationSeconds && state.durationSeconds > 0) return state.durationSeconds;
  return Math.max(0, state.furthestWatchedSeconds);
}

/**
 * Credits only continuous, 1x playback. Rewind is free. Seeking forward is
 * allowed only through already watched progress. Skipping past that frontier
 * and sped-up playback do not increase watched time.
 */
export function applyHeartbeat(current: WatchState, input: HeartbeatInput, now = new Date()): HeartbeatResult {
  const reportedDuration =
    input.duration && Number.isFinite(input.duration) && input.duration > 0 ? Math.round(input.duration) : null;
  // Lock the first confirmed duration so a shortened fake duration cannot complete the lesson.
  const durationSeconds = current.durationSeconds ?? reportedDuration;
  const rateRejected = input.playbackRate > MAX_PLAYBACK_RATE;
  const time = Math.max(0, Number.isFinite(input.currentTime) ? input.currentTime : 0);
  const maxStep = allowedStep(current.lastHeartbeatAt, now);
  const frontier = Math.max(current.furthestWatchedSeconds, current.lastPositionSeconds);
  const playing = input.state === "PLAYING" || input.state === "ENDED";

  let lastPositionSeconds = current.lastPositionSeconds;
  let furthestWatchedSeconds = current.furthestWatchedSeconds;
  let watchedRanges = current.watchedRanges;
  let jumpRejected = false;
  const frontierSlack = 0.75;
  const atFrontier = lastPositionSeconds >= frontier - frontierSlack;

  if (!rateRejected) {
    if (time + 0.35 < lastPositionSeconds) {
      lastPositionSeconds = time;
    } else if (current.completedAt) {
      lastPositionSeconds = time;
      furthestWatchedSeconds = Math.max(furthestWatchedSeconds, lastPositionSeconds);
    } else if (time > frontier + frontierSlack) {
      // New progress is allowed only while playing forward from the watched frontier.
      if (playing && atFrontier && time <= lastPositionSeconds + maxStep) {
        watchedRanges = mergeRanges(watchedRanges, lastPositionSeconds, time);
        lastPositionSeconds = time;
        furthestWatchedSeconds = Math.max(furthestWatchedSeconds, lastPositionSeconds);
      } else {
        jumpRejected = true;
      }
    } else if (time >= lastPositionSeconds) {
      if (playing && time <= lastPositionSeconds + maxStep) {
        watchedRanges = mergeRanges(watchedRanges, lastPositionSeconds, time);
      }
      lastPositionSeconds = time;
      if (playing) furthestWatchedSeconds = Math.max(furthestWatchedSeconds, lastPositionSeconds);
    }
  }

  const next = withTotals({
    ...current,
    durationSeconds,
    lastPositionSeconds,
    furthestWatchedSeconds,
    watchedRanges,
    lastHeartbeatAt: now,
  });

  const completedNow = !next.completedAt && isWatchComplete(next, input.state);
  return {
    state: completedNow ? { ...next, completedAt: now } : next,
    jumpRejected,
    rateRejected,
    completedNow,
  };
}
