import type { ResourceReference } from "./contracts/resource";
import { useCallback, useRef, type SyntheticEvent } from "react";
import { readViewState, saveViewState } from "./viewState";

export function useVideoPosition(resource: ResourceReference) {
  const lastSavedSecond = useRef(-1);
  const save = useCallback((video: HTMLVideoElement) => {
    if (video.readyState === HTMLMediaElement.HAVE_NOTHING || !Number.isFinite(video.currentTime)) return;
    lastSavedSecond.current = Math.floor(video.currentTime);
    saveViewState(resource, { time: video.currentTime });
  }, [resource]);
  const ref = useCallback((video: HTMLVideoElement | null) => {
    if (video) return () => save(video);
  }, [save]);

  return {
    ref,
    onLoadedMetadata({currentTarget: video}: SyntheticEvent<HTMLVideoElement>) {
      const time = readViewState(resource).time;
      if (typeof time === "number" && time > 0 && time < video.duration) video.currentTime = time;
    },
    onTimeUpdate({currentTarget: video}: SyntheticEvent<HTMLVideoElement>) {
      // Routine storage is throttled; unmount, seek and pause save the exact position.
      if (Math.floor(video.currentTime) !== lastSavedSecond.current) save(video);
    },
    onPause: ({currentTarget}: SyntheticEvent<HTMLVideoElement>) => save(currentTarget),
    onSeeked: ({currentTarget}: SyntheticEvent<HTMLVideoElement>) => save(currentTarget),
  };
}
