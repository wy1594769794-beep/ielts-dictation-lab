import { afterEach, expect, it, vi } from "vitest";
import { AudioController, type WordAudio } from "./audio";

const audio:WordAudio = {
  preferredAccent:"en-US",
  assets:{
    "en-US":{path:"audio/us/core-109.mp3",kind:"packaged-neural",label:"US",voice:"af_heart"},
    "en-GB":{path:"https://example.org/sample.mp3",fallbackPath:"audio/uk/core-109.wav",kind:"recording",label:"UK",voice:"human"}
  }
};
const request = {allowFallback:true,term:"below",accent:"en-US" as const,audio};
afterEach(()=>{vi.restoreAllMocks();vi.useRealTimers();});

it("falls back to local UK without making it the next default",async()=>{
  const player=new AudioController();
  const paths:string[]=[];
  vi.spyOn(HTMLMediaElement.prototype,"pause").mockImplementation(()=>{});
  vi.spyOn(HTMLMediaElement.prototype,"play").mockImplementation(async function(this:HTMLMediaElement){
    paths.push(new URL(this.src).pathname);
    if(paths.length===1) throw new Error("decode failed");
  });
  expect((await player.play(request)).accent).toBe("en-GB");
  expect((await player.play(request)).accent).toBe("en-US");
  expect(paths).toEqual(["/audio/us/core-109.mp3","/audio/uk/core-109.wav","/audio/us/core-109.mp3"]);
});

it("does not blame the network or switch accents for autoplay restrictions",async()=>{
  vi.spyOn(HTMLMediaElement.prototype,"pause").mockImplementation(()=>{});
  const play=vi.spyOn(HTMLMediaElement.prototype,"play").mockRejectedValue(new DOMException("tap","NotAllowedError"));
  await expect(new AudioController().play(request)).rejects.toMatchObject({name:"NotAllowedError"});
  expect(play).toHaveBeenCalledTimes(1);
});

it("recovers from a stalled download",async()=>{
  vi.useFakeTimers();
  vi.spyOn(HTMLMediaElement.prototype,"pause").mockImplementation(()=>{});
  vi.spyOn(HTMLMediaElement.prototype,"play").mockImplementationOnce(()=>new Promise(()=>{})).mockResolvedValue(undefined);
  const result=new AudioController().play(request);
  await vi.advanceTimersByTimeAsync(3600);
  expect((await result).accent).toBe("en-GB");
});
