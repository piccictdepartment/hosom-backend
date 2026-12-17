import assert from "node:assert/strict";
import test from "node:test";
import {
  looksLikeYouTubeUrl,
  parseYouTubeVideoId,
  youtubeEmbedUrl,
  youtubeThumbnailUrl,
  youtubeWatchUrl,
} from "../../src/utils/youtube.js";
import {
  allowedWatchPosition,
  applyHeartbeat,
  isWatchComplete,
  mergeRanges,
  parseWatchedRanges,
  rangeSeconds,
  type WatchState,
} from "../../src/modules/learning/videoWatch.js";

const empty: WatchState = {
  durationSeconds: null,
  lastPositionSeconds: 0,
  furthestWatchedSeconds: 0,
  watchedSeconds: 0,
  percentWatched: 0,
  watchedRanges: [],
  lastHeartbeatAt: null,
  completedAt: null,
};

test("parseYouTubeVideoId reads watch, share, embed, shorts, live and privacy-enhanced links", () => {
  assert.equal(parseYouTubeVideoId("https://www.youtube.com/watch?v=dQw4w9wgGcQ"), "dQw4w9wgGcQ");
  assert.equal(parseYouTubeVideoId("https://youtu.be/dQw4w9wgGcQ"), "dQw4w9wgGcQ");
  assert.equal(parseYouTubeVideoId("https://www.youtube.com/embed/dQw4w9wgGcQ"), "dQw4w9wgGcQ");
  assert.equal(parseYouTubeVideoId("https://www.youtube.com/shorts/dQw4w9wgGcQ"), "dQw4w9wgGcQ");
  assert.equal(parseYouTubeVideoId("https://www.youtube.com/live/dQw4w9wgGcQ"), "dQw4w9wgGcQ");
  assert.equal(parseYouTubeVideoId("https://m.youtube.com/watch?v=dQw4w9wgGcQ&t=12s"), "dQw4w9wgGcQ");
  assert.equal(parseYouTubeVideoId("https://music.youtube.com/watch?v=dQw4w9wgGcQ"), "dQw4w9wgGcQ");
  assert.equal(parseYouTubeVideoId("https://www.youtube-nocookie.com/embed/jNQXAC9IVRw"), "jNQXAC9IVRw");
  assert.equal(parseYouTubeVideoId("  https://youtu.be/jNQXAC9IVRw  "), "jNQXAC9IVRw");
  assert.equal(youtubeWatchUrl("dQw4w9wgGcQ"), "https://www.youtube.com/watch?v=dQw4w9wgGcQ");
  assert.equal(youtubeEmbedUrl("dQw4w9wgGcQ"), "https://www.youtube-nocookie.com/embed/dQw4w9wgGcQ");
  assert.equal(youtubeThumbnailUrl("dQw4w9wgGcQ"), "https://i.ytimg.com/vi/dQw4w9wgGcQ/hqdefault.jpg");
});

test("YouTube URL helpers reject incomplete, foreign and non-http links", () => {
  assert.equal(parseYouTubeVideoId("https://www.youtube.com/watch"), null);
  assert.equal(parseYouTubeVideoId("https://www.youtube.com/watch?v=too-short"), null);
  assert.equal(parseYouTubeVideoId("https://example.com/watch?v=dQw4w9wgGcQ"), null);
  assert.equal(parseYouTubeVideoId("javascript:alert(1)"), null);
  assert.equal(parseYouTubeVideoId("not a url"), null);
  assert.equal(parseYouTubeVideoId(""), null);
  assert.equal(parseYouTubeVideoId(null), null);
  assert.equal(looksLikeYouTubeUrl("https://www.youtube.com/watch"), true);
  assert.equal(looksLikeYouTubeUrl("https://youtu.be/"), true);
  assert.equal(looksLikeYouTubeUrl("https://vimeo.com/123"), false);
  assert.equal(looksLikeYouTubeUrl("/api/uploads/lesson.mp4"), false);
});

test("watched ranges ignore invalid entries and merge overlapping unique coverage", () => {
  assert.deepEqual(parseWatchedRanges("nope"), []);
  assert.deepEqual(
    parseWatchedRanges([
      [0, 4],
      [8, 8],
      ["x", 2],
      [-3, 2],
      [10, 6],
    ]),
    [
      [0, 4],
      [0, 2],
    ],
  );

  const merged = mergeRanges(
    [
      [0, 4],
      [8, 10],
    ],
    3.8,
    8.2,
  );
  assert.deepEqual(merged, [[0, 10]]);
  assert.equal(rangeSeconds(merged), 10);
  assert.deepEqual(mergeRanges([[0, 2]], 5, 7), [
    [0, 2],
    [5, 7],
  ]);
});

test("continuous 1x playback credits watched time and can complete near the end", () => {
  const start = new Date("2026-12-17T10:00:00.000Z");
  let state = empty;
  for (let second = 1; second <= 20; second += 1) {
    const result = applyHeartbeat(
      state,
      { currentTime: second, duration: 20, state: second === 20 ? "ENDED" : "PLAYING", playbackRate: 1 },
      new Date(start.getTime() + second * 1000),
    );
    assert.equal(result.jumpRejected, false);
    state = result.state;
  }
  assert.equal(state.percentWatched, 100);
  assert.ok(state.completedAt);
});

test("rewinding is allowed and does not double-count already watched time", () => {
  const start = new Date("2026-12-17T10:00:00.000Z");
  let state = empty;
  for (let second = 1; second <= 8; second += 1) {
    state = applyHeartbeat(
      state,
      { currentTime: second, duration: 20, state: "PLAYING", playbackRate: 1 },
      new Date(start.getTime() + second * 1000),
    ).state;
  }
  const afterRewind = applyHeartbeat(
    state,
    { currentTime: 2, duration: 20, state: "PLAYING", playbackRate: 1 },
    new Date(start.getTime() + 9000),
  );
  assert.equal(afterRewind.jumpRejected, false);
  assert.equal(afterRewind.state.lastPositionSeconds, 2);

  state = afterRewind.state;
  for (let second = 3; second <= 8; second += 1) {
    state = applyHeartbeat(
      state,
      { currentTime: second, duration: 20, state: "PLAYING", playbackRate: 1 },
      new Date(start.getTime() + (9000 + second * 1000)),
    ).state;
  }
  assert.equal(state.watchedSeconds, 8);
  assert.equal(state.percentWatched, 40);
  assert.equal(allowedWatchPosition(state), 8);
});

test("after rewinding, seeking forward is allowed only through already watched progress", () => {
  const start = new Date("2026-12-17T10:00:00.000Z");
  let state = empty;
  for (let second = 1; second <= 8; second += 1) {
    state = applyHeartbeat(
      state,
      { currentTime: second, duration: 20, state: "PLAYING", playbackRate: 1 },
      new Date(start.getTime() + second * 1000),
    ).state;
  }

  const rewound = applyHeartbeat(
    state,
    { currentTime: 2, duration: 20, state: "PAUSED", playbackRate: 1 },
    new Date(start.getTime() + 9000),
  );
  assert.equal(rewound.jumpRejected, false);
  assert.equal(rewound.state.lastPositionSeconds, 2);
  assert.equal(rewound.state.furthestWatchedSeconds, 8);

  const withinProgress = applyHeartbeat(
    rewound.state,
    { currentTime: 7, duration: 20, state: "PAUSED", playbackRate: 1 },
    new Date(start.getTime() + 10000),
  );
  assert.equal(withinProgress.jumpRejected, false);
  assert.equal(withinProgress.state.lastPositionSeconds, 7);
  assert.equal(withinProgress.state.furthestWatchedSeconds, 8);
  assert.equal(withinProgress.state.watchedSeconds, 8);

  const pastProgress = applyHeartbeat(
    withinProgress.state,
    { currentTime: 16, duration: 20, state: "PLAYING", playbackRate: 1 },
    new Date(start.getTime() + 11000),
  );
  assert.equal(pastProgress.jumpRejected, true);
  assert.equal(pastProgress.state.lastPositionSeconds, 7);
  assert.equal(pastProgress.state.furthestWatchedSeconds, 8);
});

test("paused and buffering heartbeats do not add watched coverage", () => {
  const start = new Date("2026-12-17T10:00:00.000Z");
  const playing = applyHeartbeat(
    empty,
    { currentTime: 4, duration: 20, state: "PLAYING", playbackRate: 1 },
    start,
  ).state;
  assert.equal(playing.watchedSeconds, 4);

  const paused = applyHeartbeat(
    playing,
    { currentTime: 6, duration: 20, state: "PAUSED", playbackRate: 1 },
    new Date(start.getTime() + 2000),
  );
  assert.equal(paused.jumpRejected, true);
  assert.equal(paused.state.lastPositionSeconds, 4);
  assert.equal(paused.state.watchedSeconds, 4);

  const buffering = applyHeartbeat(
    paused.state,
    { currentTime: 7, duration: 20, state: "BUFFERING", playbackRate: 1 },
    new Date(start.getTime() + 3000),
  );
  assert.equal(buffering.jumpRejected, true);
  assert.equal(buffering.state.watchedSeconds, 4);
});

test("forward jumps and sped-up playback do not complete the lesson", () => {
  const start = new Date("2026-12-17T10:00:00.000Z");
  const jumped = applyHeartbeat(
    empty,
    { currentTime: 40, duration: 40, state: "PLAYING", playbackRate: 1 },
    new Date(start.getTime() + 1000),
  );
  assert.equal(jumped.jumpRejected, true);
  assert.equal(jumped.state.watchedSeconds, 0);
  assert.equal(jumped.state.lastPositionSeconds, 0);
  assert.equal(jumped.state.completedAt, null);

  const fast = applyHeartbeat(
    empty,
    { currentTime: 2, duration: 40, state: "PLAYING", playbackRate: 1.5 },
    new Date(start.getTime() + 2000),
  );
  assert.equal(fast.rateRejected, true);
  assert.equal(fast.state.watchedSeconds, 0);
  assert.equal(fast.state.lastPositionSeconds, 0);
});

test("a locked duration cannot be shortened to manufacture completion", () => {
  const start = new Date("2026-12-17T10:00:00.000Z");
  const first = applyHeartbeat(
    empty,
    { currentTime: 2, duration: 100, state: "PLAYING", playbackRate: 1 },
    start,
  ).state;
  assert.equal(first.durationSeconds, 100);

  const shortened = applyHeartbeat(
    first,
    { currentTime: 4, duration: 5, state: "ENDED", playbackRate: 1 },
    new Date(start.getTime() + 2000),
  ).state;
  assert.equal(shortened.durationSeconds, 100);
  assert.equal(shortened.completedAt, null);
  assert.ok(shortened.percentWatched < 98);
});

test("completion requires 98 percent unique coverage near the end of the lesson", () => {
  const incomplete: WatchState = {
    ...empty,
    durationSeconds: 100,
    lastPositionSeconds: 90,
    furthestWatchedSeconds: 90,
    watchedSeconds: 90,
    percentWatched: 90,
    watchedRanges: [[0, 90]],
  };
  assert.equal(isWatchComplete(incomplete, "ENDED"), false);

  const almost: WatchState = {
    ...incomplete,
    lastPositionSeconds: 98,
    furthestWatchedSeconds: 98,
    watchedSeconds: 98,
    percentWatched: 98,
    watchedRanges: [[0, 98]],
  };
  assert.equal(isWatchComplete(almost, "PLAYING"), true);
  assert.equal(isWatchComplete({ ...almost, lastPositionSeconds: 50, furthestWatchedSeconds: 98 }, "PLAYING"), true);

  const skippedEnd: WatchState = {
    ...almost,
    lastPositionSeconds: 40,
    furthestWatchedSeconds: 40,
  };
  assert.equal(isWatchComplete(skippedEnd, "ENDED"), false);
});

test("a long gap between heartbeats still caps the allowed playhead step", () => {
  const start = new Date("2026-12-17T10:00:00.000Z");
  const first = applyHeartbeat(
    empty,
    { currentTime: 2, duration: 80, state: "PLAYING", playbackRate: 1 },
    start,
  ).state;

  const afterPause = applyHeartbeat(
    first,
    { currentTime: 30, duration: 80, state: "PLAYING", playbackRate: 1 },
    new Date(start.getTime() + 60_000),
  );
  assert.equal(afterPause.jumpRejected, true);
  assert.equal(afterPause.state.watchedSeconds, first.watchedSeconds);
  assert.equal(afterPause.state.lastPositionSeconds, 2);
});
