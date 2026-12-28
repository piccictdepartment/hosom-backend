const YOUTUBE_HOSTS = new Set([
  "youtube.com",
  "www.youtube.com",
  "m.youtube.com",
  "music.youtube.com",
  "youtu.be",
  "www.youtu.be",
  "youtube-nocookie.com",
  "www.youtube-nocookie.com",
]);

const VIDEO_ID = /^[A-Za-z0-9_-]{11}$/;

function hostOf(url: URL) {
  return url.hostname.toLowerCase();
}

function idFromPath(pathname: string, prefix: string) {
  if (!pathname.startsWith(prefix)) return null;
  const id = pathname.slice(prefix.length).split("/")[0] ?? "";
  return VIDEO_ID.test(id) ? id : null;
}

/** True when the value looks like a YouTube URL, even if the video ID is missing. */
export function looksLikeYouTubeUrl(value: string | null | undefined): boolean {
  if (!value) return false;
  try {
    return YOUTUBE_HOSTS.has(hostOf(new URL(value)));
  } catch {
    return false;
  }
}

/** Extracts the 11-character YouTube video ID from a watch, share, embed or shorts URL. */
export function parseYouTubeVideoId(value: string | null | undefined): string | null {
  if (!value) return null;
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (!YOUTUBE_HOSTS.has(hostOf(url))) return null;

  const fromQuery = url.searchParams.get("v");
  if (fromQuery && VIDEO_ID.test(fromQuery)) return fromQuery;

  if (hostOf(url) === "youtu.be" || hostOf(url) === "www.youtu.be") {
    const id = url.pathname.replace(/^\//, "").split("/")[0] ?? "";
    return VIDEO_ID.test(id) ? id : null;
  }

  return (
    idFromPath(url.pathname, "/embed/") ||
    idFromPath(url.pathname, "/shorts/") ||
    idFromPath(url.pathname, "/live/") ||
    idFromPath(url.pathname, "/v/")
  );
}

export function youtubeWatchUrl(videoId: string) {
  return `https://www.youtube.com/watch?v=${videoId}`;
}

export function youtubeEmbedUrl(videoId: string) {
  return `https://www.youtube-nocookie.com/embed/${videoId}`;
}

export function youtubeThumbnailUrl(videoId: string) {
  return `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`;
}
