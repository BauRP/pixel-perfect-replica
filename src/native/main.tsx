import React from "react";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "@tanstack/react-router";
import { getRouter } from "../router";
import "../styles.css";
import { installNativeSensorAdapters } from "../lib/sw/native-sensors";
import { installNativeMusicLibraryAdapter } from "../lib/sw/native-music-library";
import { installNativeFermataAdapter } from "../lib/sw/fermata-native";
import { createReviewedFermataSessionEngine } from "../lib/sw/fermata-session-engine";
import { registerAdapters } from "../lib/sw/engine";

declare const __SW_REVIEWED_MUSIC_CALIBRATION__:readonly number[]|null;
declare const __SW_REVIEWED_MUSIC_DECODER_STATUS__:"verified-original"|"verified-compatible-v1"|null;

const root = document.getElementById("root");
if (!root) throw new Error("SoundWorld AR: root element not found");

// The native shell shares the same pages, state, and honest unavailable adapters.
// The normal build receives null; only an explicit independently reviewed
// build can compose the real engine. Construction never starts audio.
installNativeSensorAdapters();
installNativeMusicLibraryAdapter();
installNativeFermataAdapter();
if(__SW_REVIEWED_MUSIC_CALIBRATION__!==null){
  // Every actual Play still performs the independent native package/decoder
  // admission. This does not set generationReady or publish LIVE.
  if(__SW_REVIEWED_MUSIC_DECODER_STATUS__===null)throw Error("Missing reviewed Fermata decoder mode");
  registerAdapters({engine:createReviewedFermataSessionEngine(__SW_REVIEWED_MUSIC_CALIBRATION__,undefined,__SW_REVIEWED_MUSIC_DECODER_STATUS__)});
}
createRoot(root).render(
  <React.StrictMode>
    <RouterProvider router={getRouter()} />
  </React.StrictMode>,
);
