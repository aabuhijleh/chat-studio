import { ApiError, createClient } from "@chat-studio/contracts";

declare global {
  interface Window {
    /** Set by a program that shows this page from somewhere other than the server. */
    chatStudioServer?: string;
  }
}

/** Where the server is. Every address in the app starts here. */
export const SERVER = (window.chatStudioServer ?? location.origin).replace(
  /\/$/,
  "",
);

export const call = createClient(SERVER);
export { ApiError };

export const fileUrl = {
  video: (chat: string, video: string, version: number) =>
    `${SERVER}/files/chat/${chat}/video/${video}/${version}/video.mp4`,
  poster: (chat: string, video: string, version: number) =>
    `${SERVER}/files/chat/${chat}/video/${video}/${version}/poster.jpg`,
  moment: (chat: string, action: string) =>
    `${SERVER}/files/chat/${chat}/moment/${action}`,
  upload: (chat: string | null, file: { id: string; name: string }) =>
    `${SERVER}/files/${chat ? `chat/${chat}/` : ""}upload/${file.id}/${encodeURIComponent(file.name)}`,
};
