import { clock } from "@chat-studio/contracts";
import {
  MaximizeIcon,
  PauseIcon,
  PlayIcon,
  Volume2Icon,
  VolumeXIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { cn } from "~/lib/utils";
import { player } from "~/ui";

import { Button } from "./ui/button";

const SPEEDS = [1, 1.5, 2, 0.5];

/** A pause or a page change before the first picture makes the browser give up on a play. That is no error. */
const play = (video: HTMLVideoElement) => void video.play().catch(() => {});

/** Plays in place, in the chat. `chapters` mark the track; `seek` lets the card jump to one. */
export function VideoPlayer({
  src,
  poster,
  size,
  length: known = 0,
  label,
  chapters = [],
  autoPlay = false,
  newest = false,
  onPoint,
  seekRef,
}: {
  src: string;
  poster?: string;
  /** Known before the file loads, so nothing on the page moves when it does. */
  size?: { width: number; height: number };
  length?: number;
  label: string;
  chapters?: { at: number; label: string }[];
  autoPlay?: boolean;
  /** Shortcuts act on this video until another one plays. */
  newest?: boolean;
  onPoint?: (time: number) => void;
  seekRef?: React.RefObject<((time: number) => void) | null>;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const point = useRef(onPoint);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [length, setLength] = useState(known);
  const [muted, setMuted] = useState(autoPlay);
  const [speed, setSpeed] = useState(1);
  const [handle] = useState(() => ({
    toggle: () => {
      const element = video.current;
      if (element?.paused) play(element);
      else element?.pause();
    },
    comment: () => point.current?.(video.current?.currentTime ?? 0),
  }));

  useEffect(() => {
    point.current = onPoint;
  });

  useEffect(() => {
    if (newest) player.set(handle);
    return () => {
      if (player.get() === handle) player.set(null);
    };
  }, [handle, newest]);

  useEffect(() => {
    if (!playing) return;
    let request = 0;
    const follow = () => {
      setTime(video.current?.currentTime ?? 0);
      request = requestAnimationFrame(follow);
    };
    follow();
    return () => cancelAnimationFrame(request);
  }, [playing]);

  const seek = (to: number) => {
    if (!video.current) return;
    video.current.currentTime = to;
    setTime(to);
  };
  useEffect(() => {
    if (seekRef) {
      seekRef.current = (to) => {
        seek(to);
        if (video.current) play(video.current);
      };
    }
  });

  const share = length ? time / length : 0;
  return (
    <div
      ref={frame}
      className="group/player relative overflow-hidden rounded-xl border bg-black"
      data-playing={playing || undefined}
    >
      <video
        ref={video}
        src={src}
        poster={poster}
        aria-label={label}
        autoPlay={autoPlay}
        muted={muted}
        playsInline
        {...(size && {
          style: { aspectRatio: `${size.width} / ${size.height}` },
        })}
        preload="metadata"
        className="block max-h-[70vh] w-full cursor-pointer in-[:fullscreen]:h-full in-[:fullscreen]:max-h-none"
        onClick={handle.toggle}
        onPlay={(event) => {
          for (const other of document.querySelectorAll("video")) {
            if (other !== event.currentTarget) other.pause();
          }
          player.set(handle);
          setPlaying(true);
        }}
        onPause={() => setPlaying(false)}
        onTimeUpdate={(event) => setTime(event.currentTarget.currentTime)}
        onDurationChange={(event) => {
          const { duration } = event.currentTarget;
          // A recording made in the browser has no length until something seeks past its end.
          if (duration === Infinity) event.currentTarget.currentTime = 1e7;
          else if (duration) setLength(duration);
        }}
      />
      {!playing && time === 0 && (
        <button
          type="button"
          aria-label={`Play ${label}`}
          onClick={handle.toggle}
          className="absolute inset-0 m-auto flex size-14 cursor-pointer items-center justify-center rounded-full bg-black/70 text-white ring-1 ring-white/25 transition-transform hover:scale-105"
        >
          <PlayIcon className="size-6 translate-x-0.5 fill-current" />
        </button>
      )}
      <div
        className={cn(
          "absolute inset-x-0 bottom-0 bg-linear-to-t from-black/85 to-transparent px-2 pt-8 pb-1.5 text-white transition-opacity",
          "group-data-playing/player:opacity-0 group-hover/player:opacity-100 group-has-focus-visible/player:opacity-100",
          time === 0 && !playing && "opacity-0",
        )}
      >
        <div className="relative mx-1.5 h-4">
          <div className="absolute inset-x-0 top-1.5 h-1 overflow-hidden rounded-full bg-white/30">
            <div
              className="h-full bg-white"
              style={{ width: `${share * 100}%` }}
            />
          </div>
          {length > 0 &&
            chapters
              .filter((chapter) => chapter.at > 0)
              .map((chapter) => (
                <div
                  key={chapter.at}
                  className="absolute top-1.5 h-1 w-0.5 bg-black"
                  style={{ left: `${(chapter.at / length) * 100}%` }}
                />
              ))}
          <div
            className="absolute top-0.5 size-3 -translate-x-1/2 rounded-full bg-white"
            style={{ left: `${share * 100}%` }}
          />
          <input
            type="range"
            aria-label="Position"
            aria-valuetext={`${clock(time)} of ${clock(length)}`}
            min={0}
            max={length || 1}
            step={0.1}
            value={time}
            onChange={(event) => seek(Number(event.target.value))}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          />
        </div>
        <div className="flex items-center gap-1">
          <Button
            variant="media-action"
            size="icon-sm"
            aria-label={playing ? "Pause" : "Play"}
            onClick={handle.toggle}
          >
            {playing ? (
              <PauseIcon className="fill-current" />
            ) : (
              <PlayIcon className="fill-current" />
            )}
          </Button>
          <Button
            variant="media-action"
            size="icon-sm"
            aria-label={muted ? "Turn sound on" : "Turn sound off"}
            onClick={() => setMuted(!muted)}
          >
            {muted ? <VolumeXIcon /> : <Volume2Icon />}
          </Button>
          <span className="px-1 text-xs tabular-nums">
            {clock(time)} / {clock(length)}
          </span>
          <span className="flex-1" />
          <Button
            variant="media-action"
            size="sm"
            aria-label={`Speed ${speed}×`}
            onClick={() => {
              const next = SPEEDS[(SPEEDS.indexOf(speed) + 1) % SPEEDS.length]!;
              setSpeed(next);
              if (video.current) video.current.playbackRate = next;
            }}
          >
            {speed}×
          </Button>
          <Button
            variant="media-action"
            size="icon-sm"
            aria-label="Full screen"
            onClick={() =>
              void (document.fullscreenElement
                ? document.exitFullscreen()
                : frame.current?.requestFullscreen())
            }
          >
            <MaximizeIcon />
          </Button>
        </div>
      </div>
    </div>
  );
}
