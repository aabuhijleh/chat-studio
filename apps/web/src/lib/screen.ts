const stop = (stream: MediaStream) =>
  stream.getTracks().forEach((track) => track.stop());

const stamp = () =>
  new Date()
    .toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    .replace(":", ".");

/** Asks which screen or window to use, then returns one picture of it. */
export async function takeScreenshot(): Promise<File> {
  const stream = await navigator.mediaDevices.getDisplayMedia({ video: true });
  try {
    const video = document.createElement("video");
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    const canvas = document.createElement("canvas");
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    canvas.getContext("2d")!.drawImage(video, 0, 0);
    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/png"),
    );
    if (!blob) throw new Error("The browser returned an empty picture.");
    return new File([blob], `Screenshot ${stamp()}.png`, { type: "image/png" });
  } finally {
    stop(stream);
  }
}

export interface Recording {
  stop: () => void;
  file: Promise<File>;
}

export async function recordScreen(): Promise<Recording> {
  const stream = await navigator.mediaDevices.getDisplayMedia({
    video: true,
    audio: true,
  });
  const type = MediaRecorder.isTypeSupported("video/mp4")
    ? "video/mp4"
    : "video/webm";
  const recorder = new MediaRecorder(stream, { mimeType: type });
  const parts: Blob[] = [];
  recorder.ondataavailable = (event) => parts.push(event.data);
  const file = new Promise<File>((resolve) => {
    recorder.onstop = () => {
      stop(stream);
      resolve(
        new File(parts, `Recording ${stamp()}.${type.slice(6)}`, { type }),
      );
    };
  });
  const finish = () => recorder.state !== "inactive" && recorder.stop();
  stream.getVideoTracks()[0]?.addEventListener("ended", finish);
  recorder.start();
  return { stop: finish, file };
}
